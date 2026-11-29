import type { SqlJsStatic } from 'sql.js';
import { allocate, validateSplits, type OpenInvoice } from '../domain/allocate';
import { parseCsv, toCsv, type Cell } from '../domain/csv';
import { formatNairobi, nairobiDay } from '../domain/dates';
import {
  OWED_FIELDS,
  STATEMENT_FIELDS,
  applySaved,
  detectOwedColumns,
  detectStatementColumns,
  headerSignature,
  readSaved,
  toSaved,
  validateOwedMapping,
  validateStatementMapping,
  type OwedMapping,
  type StatementMapping,
} from '../domain/mapping';
import { centsToDecimal, formatKes } from '../domain/money';
import { maskPhone, phoneKey } from '../domain/normalize';
import { parseOwed } from '../domain/owed';
import {
  ageing,
  buildReconciliation,
  ReconciliationImbalance,
  type ReconRow,
} from '../domain/reconcile';
import { buildIndex, matchPayment } from '../domain/rules';
import {
  parseStatement,
  planImport,
  receiptKey,
  type KnownReceipt,
  type PlannedRow,
} from '../domain/statement';
import {
  DEFAULT_SETTINGS,
  type AccountRec,
  type Confidence,
  type Evidence,
  type ExcludeReason,
  type InvoiceRec,
  type KnownPhone,
  type MatchSettings,
  type RowState,
  type RuleId,
  type Split,
} from '../domain/types';
import type {
  AccountOption,
  AppState,
  BulkResult,
  CandidateInfo,
  ChangesView,
  CloseRequest,
  CustomerLine,
  CustomerStatement,
  DecideCommand,
  DecisionInfo,
  ExportFile,
  ExportKind,
  FileInput,
  FileInspection,
  ImportRequest,
  InvoiceInfo,
  MatchRunResult,
  MatchSummary,
  OwedImportRequest,
  OwedImportResult,
  OwedInspection,
  OwedPreview,
  PeriodInfo,
  ReconciliationView,
  RowDetail,
  RowItem,
  RowPage,
  RowQuery,
  SettingsPatch,
  StatementImportResult,
  StatementInspection,
  StatementPreview,
  ViewCounts,
} from './api';
import { Db, type Param } from './db';
import { AppError } from './errors';
import { SCHEMA_SQL, SCHEMA_VERSION } from './schema';

export interface Persistence {
  load(): Promise<Uint8Array | null>;
  save(bytes: Uint8Array): Promise<boolean>;
  clear(): Promise<void>;
}

export interface Deps {
  SQL: SqlJsStatic;
  persistence: Persistence;
  /** The only source of "now". */
  clock: () => number;
  /** Delay before a change is written to storage, in milliseconds. 0 writes at the next flush. */
  saveDelayMs?: number;
}

export type Progress = (stage: string, done: number, total: number) => void;

const MAX_PERIODS = 60;
const RESERVED = new Set(['auto', 'system']);

const toHex = (buf: ArrayBuffer) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function sha256(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return toHex(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
}

function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

interface ItemRec extends RowRec {
  top_account: string | null;
  top_customer: string | null;
  top_conf: Confidence | null;
  top_ev: string | null;
  m_account: string | null;
  m_customer: string | null;
  m_by: string | null;
}

interface RowRec {
  id: number;
  period_id: number;
  receipt: string;
  completed_at: number;
  amount_cents: number;
  account_raw: string;
  payer_name: string;
  payer_phone: string;
  phone_key: string | null;
  state: RowState;
  exclude_reason: ExcludeReason | null;
  park_reason: string | null;
  note: string;
  details: string;
  status_raw: string;
  line_no: number;
  locked: number;
  link_row_id: number | null;
}

const ROW_COLUMNS = `r.id, r.period_id, r.receipt, r.completed_at, r.amount_cents, r.account_raw, r.payer_name, r.payer_phone,
  r.phone_key, r.state, r.exclude_reason, r.park_reason, r.note, r.details, r.status_raw, r.line_no, r.locked, r.link_row_id`;

export class ReconService {
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  private persisted = true;
  private persistMessage = 'Saved on this device.';

  private constructor(
    private db: Db,
    private readonly deps: Deps,
  ) {}

  /** Opens the saved database, or starts an empty one. */
  static async open(deps: Deps): Promise<ReconService> {
    let bytes: Uint8Array | null;
    try {
      bytes = await deps.persistence.load();
    } catch {
      bytes = null;
    }
    if (bytes) {
      try {
        const db = Db.create(deps.SQL, bytes);
        const v = db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'schema_version'");
        if (v && Number(v.value) > SCHEMA_VERSION) {
          db.close();
          throw new AppError(
            'storage_newer',
            'The saved data was made by a newer version of this app. Reset to start again.',
          );
        }
        if (v) return new ReconService(db, deps);
        db.close();
      } catch (e) {
        if (e instanceof AppError) throw e;
        /* unreadable snapshot: start empty rather than refuse to open */
      }
    }
    return new ReconService(ReconService.fresh(deps), deps);
  }

  private static fresh(deps: Deps): Db {
    const db = Db.create(deps.SQL);
    db.exec(SCHEMA_SQL);
    db.run("INSERT INTO meta (key, value) VALUES ('schema_version', ?)", [String(SCHEMA_VERSION)]);
    db.run("INSERT INTO meta (key, value) VALUES ('operator', 'Clerk')");
    return db;
  }

  // ---- persistence ---------------------------------------------------------------------------

  private touch(): void {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => void this.flush(), this.deps.saveDelayMs ?? 400);
  }

  /** Writes the database to storage now. Failure is remembered and shown, never thrown into the middle of work. */
  async flush(): Promise<boolean> {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (!this.dirty) return this.persisted;
    this.dirty = false;
    try {
      const ok = await this.deps.persistence.save(this.db.export());
      this.persisted = ok;
      this.persistMessage = ok
        ? 'Saved on this device.'
        : 'Not saved on this device: the browser refused to store it. Export your work before closing.';
    } catch {
      this.persisted = false;
      this.persistMessage =
        'Not saved on this device: the browser refused to store it. Export your work before closing.';
    }
    return this.persisted;
  }

  /** Wipes everything: the database, the saved mappings and the stored copy. */
  async resetAll(): Promise<void> {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.dirty = false;
    this.db.close();
    try {
      await this.deps.persistence.clear();
    } catch {
      /* nothing stored, or storage blocked: the in-memory database is still replaced */
    }
    this.db = ReconService.fresh(this.deps);
    this.persisted = true;
    this.persistMessage = 'Saved on this device.';
    this.audit('system', 'reset', 'All data cleared.');
    this.touch();
  }

  close(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.db.close();
  }

  // ---- small helpers -------------------------------------------------------------------------

  private now(): number {
    return this.deps.clock();
  }

  private meta(key: string): string | null {
    return (
      this.db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key])?.value ?? null
    );
  }

  private setMeta(key: string, value: string): void {
    this.db.run(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [key, value],
    );
  }

  private audit(who: string, event: string, detail: string): void {
    this.db.run('INSERT INTO audit_log (at, who, event, detail) VALUES (?, ?, ?, ?)', [
      this.now(),
      who,
      event,
      detail,
    ]);
  }

  private operator(): string {
    return this.meta('operator') ?? 'Clerk';
  }

  setOperator(name: string): string {
    const clean = name.normalize('NFKC').trim().replace(/\s+/g, ' ');
    if (clean.length < 1 || clean.length > 40)
      throw new AppError('invalid', 'Enter a name of 1 to 40 characters.');
    if (RESERVED.has(clean.toLowerCase()))
      throw new AppError('reserved_name', 'That name is used by the app itself. Choose another.');
    this.setMeta('operator', clean);
    this.touch();
    return clean;
  }

  getSettings(): MatchSettings {
    const raw = this.meta('settings');
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    try {
      const v = JSON.parse(raw) as Partial<MatchSettings>;
      return {
        autoAccept: {
          amount_date: v.autoAccept?.amount_date === true,
          phone: v.autoAccept?.phone === true,
        },
        implicitPrefix: typeof v.implicitPrefix === 'string' ? v.implicitPrefix.slice(0, 12) : '',
        extraPrefixes: Array.isArray(v.extraPrefixes)
          ? v.extraPrefixes
              .filter((p): p is string => typeof p === 'string')
              .slice(0, 10)
              .map((p) => p.slice(0, 12))
          : [],
        dateWindowDays:
          Number.isInteger(v.dateWindowDays) &&
          (v.dateWindowDays as number) >= 1 &&
          (v.dateWindowDays as number) <= 365
            ? (v.dateWindowDays as number)
            : DEFAULT_SETTINGS.dateWindowDays,
      };
    } catch {
      return structuredClone(DEFAULT_SETTINGS);
    }
  }

  saveSettings(patch: SettingsPatch): MatchSettings {
    const cur = this.getSettings();
    if (patch.autoAmountDate !== undefined) cur.autoAccept.amount_date = patch.autoAmountDate;
    if (patch.autoPhone !== undefined) cur.autoAccept.phone = patch.autoPhone;
    if (patch.implicitPrefix !== undefined)
      cur.implicitPrefix = patch.implicitPrefix.trim().slice(0, 12);
    if (patch.extraPrefixes !== undefined)
      cur.extraPrefixes = patch.extraPrefixes
        .map((p) => p.trim())
        .filter((p) => p !== '')
        .slice(0, 10)
        .map((p) => p.slice(0, 12));
    if (patch.dateWindowDays !== undefined) {
      if (
        !Number.isInteger(patch.dateWindowDays) ||
        patch.dateWindowDays < 1 ||
        patch.dateWindowDays > 365
      ) {
        throw new AppError(
          'invalid',
          'The date window must be a whole number of days from 1 to 365.',
        );
      }
      cur.dateWindowDays = patch.dateWindowDays;
    }
    this.setMeta('settings', JSON.stringify(cur));
    this.audit(this.operator(), 'settings', JSON.stringify(cur));
    this.touch();
    return cur;
  }

  // ---- periods -------------------------------------------------------------------------------

  private periodRow(id: number): PeriodInfo | null {
    const p = this.db.get<{
      id: number;
      label: string;
      start_day: string;
      end_day: string;
      status: 'open' | 'closed';
      closed_at: number | null;
      closed_by: string | null;
      close_checksum: string | null;
      n: number;
    }>(
      `SELECT p.id, p.label, p.start_day, p.end_day, p.status, p.closed_at, p.closed_by, p.close_checksum,
              (SELECT COUNT(*) FROM statement_rows r WHERE r.period_id = p.id) AS n FROM periods p WHERE p.id = ?`,
      [id],
    );
    return p
      ? {
          id: p.id,
          label: p.label,
          startDay: p.start_day,
          endDay: p.end_day,
          status: p.status,
          closedAt: p.closed_at,
          closedBy: p.closed_by,
          closeChecksum: p.close_checksum,
          rowCount: p.n,
        }
      : null;
  }

  listPeriods(): PeriodInfo[] {
    return this.db
      .all<{ id: number }>('SELECT id FROM periods ORDER BY start_day, id')
      .map((r) => this.periodRow(r.id))
      .filter((p): p is PeriodInfo => p !== null);
  }

  private currentPeriodId(): number | null {
    const v = this.meta('current_period');
    const id = v === null ? null : Number(v);
    if (id !== null && this.periodRow(id)) return id;
    const first = this.db.get<{ id: number }>(
      'SELECT id FROM periods ORDER BY start_day DESC, id DESC LIMIT 1',
    );
    return first?.id ?? null;
  }

  selectPeriod(id: number): void {
    if (!this.periodRow(id)) throw new AppError('not_found', 'That period does not exist.');
    this.setMeta('current_period', String(id));
    this.touch();
  }

  createPeriod(label: string, startDay: string, endDay: string): number {
    const clean = label.normalize('NFKC').trim().replace(/\s+/g, ' ');
    if (clean.length < 1 || clean.length > 40)
      throw new AppError('invalid', 'Give the period a name of 1 to 40 characters.');
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(startDay) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(endDay) ||
      startDay > endDay
    ) {
      throw new AppError(
        'invalid',
        'The period needs a start date that is not after its end date.',
      );
    }
    if ((this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM periods')?.n ?? 0) >= MAX_PERIODS)
      throw new AppError('invalid', 'There are too many periods. Reset the demo to start again.');
    if (this.db.get('SELECT 1 FROM periods WHERE label = ?', [clean]))
      throw new AppError('invalid', 'A period with that name already exists.');
    this.db.run('INSERT INTO periods (label, start_day, end_day, created_at) VALUES (?, ?, ?, ?)', [
      clean,
      startDay,
      endDay,
      this.now(),
    ]);
    const id = this.db.lastId();
    this.audit(this.operator(), 'period_created', `${clean} ${startDay} to ${endDay}`);
    this.setMeta('current_period', String(id));
    this.touch();
    return id;
  }

  getState(): AppState {
    const cp = this.currentPeriodId();
    const n = (sql: string, p: Param[] = []) => this.db.get<{ n: number }>(sql, p)?.n ?? 0;
    const counts = {
      accounts: n('SELECT COUNT(*) AS n FROM accounts'),
      invoices: n('SELECT COUNT(*) AS n FROM invoices'),
      statements: n("SELECT COUNT(*) AS n FROM imports WHERE kind = 'statement'"),
      rows:
        cp === null ? 0 : n('SELECT COUNT(*) AS n FROM statement_rows WHERE period_id = ?', [cp]),
      awaiting:
        cp === null
          ? 0
          : n(
              "SELECT COUNT(*) AS n FROM statement_rows WHERE period_id = ? AND state IN ('new','unmatched','suggested')",
              [cp],
            ),
      unmatched:
        cp === null
          ? 0
          : n(
              "SELECT COUNT(*) AS n FROM statement_rows WHERE period_id = ? AND state = 'unmatched'",
              [cp],
            ),
    };
    const pending =
      cp === null
        ? 0
        : n("SELECT COUNT(*) AS n FROM statement_rows WHERE period_id = ? AND state = 'new'", [cp]);
    return {
      operator: this.operator(),
      periods: this.listPeriods(),
      currentPeriodId: cp,
      counts,
      matched: cp !== null && counts.rows > 0 && pending === 0,
      settings: this.getSettings(),
      storage: { persisted: this.persisted, message: this.persistMessage },
    };
  }

  // ---- file inspection and preview -----------------------------------------------------------

  private readTable(file: FileInput) {
    if (file.bytes.length === 0) throw new AppError('bad_file', 'The file is empty.');
    const text = decodeText(file.bytes);
    const parsed = parseCsv(text);
    if (!parsed.ok) throw new AppError('bad_file', parsed.message);
    if (parsed.rows.length < 2)
      throw new AppError(
        'bad_file',
        'The file has a header but no rows. Check that you exported the right statement.',
      );
    return parsed;
  }

  private savedMapping<F extends string>(
    kind: 'statement' | 'owed',
    headers: string[],
    allowed: readonly F[],
  ) {
    const row = this.db.get<{ mapping_json: string }>(
      'SELECT mapping_json FROM mappings WHERE kind = ? AND signature = ?',
      [kind, headerSignature(headers)],
    );
    if (!row) return null;
    try {
      return readSaved(JSON.parse(row.mapping_json), allowed);
    } catch {
      return null;
    }
  }

  async inspectStatement(file: FileInput): Promise<StatementInspection> {
    const t = this.readTable(file);
    const headers = t.rows[0] ?? [];
    const saved = this.savedMapping('statement', headers, STATEMENT_FIELDS);
    const checksum = await sha256(file.bytes);
    const suggestion = saved
      ? {
          columns: applySaved(saved, headers),
          dateFormat: saved.dateFormat,
          zone: saved.zone,
          fromSaved: true,
        }
      : {
          columns: detectStatementColumns(headers),
          dateFormat: 'auto' as const,
          zone: 'nairobi' as const,
          fromSaved: false,
        };
    return this.inspection(file, t, headers, checksum, suggestion, 'statement');
  }

  async inspectOwed(file: FileInput): Promise<OwedInspection> {
    const t = this.readTable(file);
    const headers = t.rows[0] ?? [];
    const saved = this.savedMapping('owed', headers, OWED_FIELDS);
    const checksum = await sha256(file.bytes);
    const suggestion = saved
      ? {
          columns: applySaved(saved, headers),
          dateFormat: saved.dateFormat,
          zone: saved.zone,
          fromSaved: true,
        }
      : {
          columns: detectOwedColumns(headers),
          dateFormat: 'auto' as const,
          zone: 'nairobi' as const,
          fromSaved: false,
        };
    return this.inspection(file, t, headers, checksum, suggestion, 'owed');
  }

  private inspection<F extends string>(
    file: FileInput,
    t: { rows: string[][]; delimiter: string; fieldsTruncated: number },
    headers: string[],
    checksum: string,
    suggestion: FileInspection<F>['suggestion'],
    kind: 'statement' | 'owed',
  ): FileInspection<F> {
    const prior = this.db.get<{ created_at: number; label: string | null }>(
      `SELECT i.created_at, p.label FROM imports i LEFT JOIN periods p ON p.id = i.period_id WHERE i.kind = ? AND i.checksum = ? ORDER BY i.id LIMIT 1`,
      [kind, checksum],
    );
    return {
      name: file.name,
      checksum,
      byteCount: file.bytes.length,
      delimiter: t.delimiter,
      headers,
      sample: t.rows.slice(1, 6),
      rowCount: t.rows.length - 1,
      suggestion,
      fieldsTruncated: t.fieldsTruncated,
      alreadyImported: prior ? { when: prior.created_at, period: prior.label } : null,
    };
  }

  private statementMapping(m: ImportRequest['mapping']): StatementMapping {
    const clean: StatementMapping['columns'] = {};
    for (const f of STATEMENT_FIELDS) {
      const v = m.columns[f];
      if (v !== undefined && v !== null) clean[f] = v;
    }
    return { columns: clean, dateFormat: m.dateFormat, zone: m.zone };
  }

  private knownReceipts(): Map<string, KnownReceipt> {
    const known = new Map<string, KnownReceipt>();
    for (const r of this.db.all<{
      id: number;
      receipt: string;
      receipt_key: string;
      amount_cents: number;
      account_raw: string;
      completed_at: number;
      exclude_reason: string | null;
    }>(
      'SELECT id, receipt, receipt_key, amount_cents, account_raw, completed_at, exclude_reason FROM statement_rows ORDER BY id',
    )) {
      if (r.exclude_reason === 'duplicate' || known.has(r.receipt_key)) continue;
      known.set(r.receipt_key, {
        receipt: r.receipt,
        amountCents: r.amount_cents,
        account: r.account_raw,
        completedAt: r.completed_at,
        stored: true,
        rowId: r.id,
      });
    }
    return known;
  }

  previewStatement(
    file: FileInput,
    mapping: ImportRequest['mapping'],
    periodId: number | null,
    controlTotalCents: number | null,
  ): StatementPreview {
    const t = this.readTable(file);
    const m = this.statementMapping(mapping);
    const problems = validateStatementMapping(m, t.rows[0]?.length ?? 0);
    const empty: StatementPreview = {
      problems,
      rows: 0,
      issues: [],
      issueCount: 0,
      dateFormat: '',
      dateAmbiguous: false,
      dateConflict: false,
      totalCents: 0,
      kinds: {},
      firstDay: null,
      lastDay: null,
      duplicates: 0,
      outsidePeriod: 0,
      controlDifferenceCents: null,
      suggestedPeriod: { label: '', startDay: '', endDay: '' },
    };
    if (problems.length > 0) return empty;
    const parsed = parseStatement(t.rows, m);
    const plan = planImport(parsed.rows, this.knownReceipts());
    const kinds: Record<string, number> = {};
    for (const p of plan) {
      const k = p.state === 'new' ? 'payment' : (p.excludeReason ?? p.parkReason ?? p.state);
      kinds[k] = (kinds[k] ?? 0) + 1;
    }
    const days = parsed.rows.map((r) => nairobiDay(r.completedAt)).sort();
    const first = days[0] ?? null;
    const last = days[days.length - 1] ?? null;
    const period = periodId === null ? null : this.periodRow(periodId);
    return {
      problems,
      rows: parsed.rows.length,
      issues: parsed.issues
        .slice(0, 50)
        .map((i) => ({ lineNo: i.lineNo, message: i.message, raw: i.raw })),
      issueCount: parsed.issues.length,
      dateFormat: parsed.dateFormat,
      dateAmbiguous: parsed.dateAmbiguous,
      dateConflict: parsed.dateConflict,
      totalCents: parsed.totalCents,
      kinds,
      firstDay: first,
      lastDay: last,
      duplicates: kinds.duplicate ?? 0,
      outsidePeriod: period
        ? days.filter((d) => d < period.startDay || d > period.endDay).length
        : 0,
      controlDifferenceCents:
        controlTotalCents === null ? null : parsed.totalCents - controlTotalCents,
      suggestedPeriod: suggestPeriod(first, last),
    };
  }

  // ---- importing the statement ---------------------------------------------------------------

  async importStatement(req: ImportRequest): Promise<StatementImportResult> {
    const t = this.readTable(req.file);
    const m = this.statementMapping(req.mapping);
    const problems = validateStatementMapping(m, t.rows[0]?.length ?? 0);
    if (problems.length > 0)
      throw new AppError(
        'bad_mapping',
        problems[0]?.message ?? 'The column choices are not complete.',
      );
    const checksum = await sha256(req.file.bytes);
    const prior = this.db.get<{ created_at: number; label: string | null }>(
      "SELECT i.created_at, p.label FROM imports i LEFT JOIN periods p ON p.id = i.period_id WHERE i.kind = 'statement' AND i.checksum = ? ORDER BY i.id LIMIT 1",
      [checksum],
    );
    if (prior) {
      throw new AppError(
        'duplicate_file',
        `This exact file was already imported on ${formatNairobi(prior.created_at)}${prior.label ? ` into ${prior.label}` : ''}. Importing it again would count every payment twice.`,
      );
    }
    const parsed = parseStatement(t.rows, m);
    if (parsed.rows.length === 0)
      throw new AppError(
        'bad_file',
        'No row could be read with these column choices. Check the date layout and the amount column.',
      );
    if (parsed.issues.length > 0 && !req.acceptRejected) {
      throw new AppError(
        'needs_ack',
        `${parsed.issues.length} row${parsed.issues.length === 1 ? '' : 's'} could not be read. Review them, then choose to set them aside.`,
      );
    }
    const diff = req.controlTotalCents === null ? null : parsed.totalCents - req.controlTotalCents;
    if (diff !== null && diff !== 0 && req.controlNote.trim().length < 5) {
      throw new AppError(
        'control_total',
        `The rows add up to ${formatKes(parsed.totalCents)} but you entered ${formatKes(req.controlTotalCents as number)}. Say why that is acceptable, or fix the file.`,
      );
    }
    const days = parsed.rows.map((r) => nairobiDay(r.completedAt)).sort();
    const sug = suggestPeriod(days[0] ?? null, days[days.length - 1] ?? null);

    const result = this.db.tx(() => {
      let periodId = req.periodId;
      if (periodId === null) {
        const np = req.newPeriod ?? sug;
        periodId = this.createPeriod(np.label, np.startDay, np.endDay);
      }
      const period = this.periodRow(periodId);
      if (!period) throw new AppError('not_found', 'That period does not exist.');
      if (period.status === 'closed')
        throw new AppError(
          'period_closed',
          'This period is closed. Reopen it, with a reason, before importing into it.',
        );
      const plan = planImport(parsed.rows, this.knownReceipts());
      const now = this.now();
      this.db.run(
        `INSERT INTO imports (kind, period_id, filename, checksum, bytes, row_count, rejected_count, rejected_json, total_cents, control_total_cents, control_note, mapping_json, created_at)
         VALUES ('statement', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          periodId,
          req.file.name.slice(0, 200),
          checksum,
          req.file.bytes.length,
          parsed.rows.length,
          parsed.issues.length,
          JSON.stringify(
            parsed.issues
              .slice(0, 500)
              .map((i) => ({ lineNo: i.lineNo, message: i.message, raw: i.raw })),
          ),
          parsed.totalCents,
          req.controlTotalCents,
          diff && diff !== 0 ? req.controlNote.trim().slice(0, 300) : null,
          JSON.stringify(m),
          now,
        ],
      );
      const importId = this.db.lastId();
      const idByLine = new Map<number, number>();
      const idByReceipt = new Map<string, number>();
      let payments = 0;
      let duplicates = 0;
      let excluded = 0;
      let parked = 0;
      for (const p of plan) {
        this.insertRow(importId, periodId, p, now);
        const id = this.db.lastId();
        idByLine.set(p.row.lineNo, id);
        if (!idByReceipt.has(receiptKey(p.row.receipt)))
          idByReceipt.set(receiptKey(p.row.receipt), id);
        if (p.state === 'new') payments++;
        else if (p.state === 'parked') parked++;
        else if (p.excludeReason === 'duplicate') duplicates++;
        else excluded++;
      }
      for (const p of plan) {
        const id = idByLine.get(p.row.lineNo) as number;
        if (p.excludeReason === 'duplicate' && p.linkReceipt) {
          const orig =
            idByReceipt.get(receiptKey(p.linkReceipt)) ??
            this.db.get<{ id: number }>(
              'SELECT id FROM statement_rows WHERE receipt_key = ? AND exclude_reason IS NOT ? ORDER BY id LIMIT 1',
              [receiptKey(p.linkReceipt), 'duplicate'],
            )?.id;
          if (orig && orig !== id)
            this.db.run('UPDATE statement_rows SET link_row_id = ? WHERE id = ?', [orig, id]);
        } else if (p.linkReceipt) {
          const other = idByReceipt.get(receiptKey(p.linkReceipt)) ?? p.linkRowId;
          if (other)
            this.db.run('UPDATE statement_rows SET link_row_id = ? WHERE id = ?', [other, id]);
        }
        if (p.linkRowId !== undefined && p.excludeReason === 'reversal')
          this.reverseStored(p.linkRowId, id, p.row.receipt);
      }
      const saved = toSaved(t.rows[0] ?? [], m.columns, m.dateFormat, m.zone);
      this.db.run(
        'INSERT INTO mappings (kind, signature, mapping_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(kind, signature) DO UPDATE SET mapping_json = excluded.mapping_json, updated_at = excluded.updated_at',
        ['statement', headerSignature(t.rows[0] ?? []), JSON.stringify(saved), now],
      );
      this.audit(
        this.operator(),
        'import_statement',
        `${req.file.name} ${checksum.slice(0, 12)} rows=${parsed.rows.length} rejected=${parsed.issues.length} total=${parsed.totalCents}`,
      );
      this.setMeta('current_period', String(periodId));
      return {
        importId,
        periodId,
        rows: parsed.rows.length,
        payments,
        duplicates,
        excluded,
        parked,
        rejected: parsed.issues.length,
        totalCents: parsed.totalCents,
        checksum,
        outsidePeriod: days.filter((d) => d < period.startDay || d > period.endDay).length,
      };
    });
    this.touch();
    return result;
  }

  private insertRow(importId: number, periodId: number, p: PlannedRow, now: number): void {
    const r = p.row;
    this.db.run(
      `INSERT INTO statement_rows (import_id, period_id, line_no, receipt, receipt_key, completed_at, details, status_raw, amount_cents, account_raw,
         payer_name, payer_phone, phone_key, state, exclude_reason, park_reason, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        importId,
        periodId,
        r.lineNo,
        r.receipt,
        receiptKey(r.receipt),
        r.completedAt,
        r.details,
        r.statusRaw,
        r.amountCents,
        r.account,
        r.name,
        r.phone,
        phoneKey(r.phone)?.key ?? null,
        p.state,
        p.excludeReason ?? null,
        p.parkReason ?? null,
        p.note,
        now,
      ],
    );
    if (p.state === 'parked') {
      this.db.run('INSERT INTO exceptions (row_id, kind, detail) VALUES (?, ?, ?)', [
        this.db.lastId(),
        p.parkReason ?? 'parked',
        p.note,
      ]);
    }
  }

  /** A reversal arrived for a payment that is already stored: take that payment out of the matched money, with a logged decision. */
  private reverseStored(originalId: number, reversalRowId: number, reversalReceipt: string): void {
    const orig = this.db.get<RowRec>(`SELECT ${ROW_COLUMNS} FROM statement_rows r WHERE r.id = ?`, [
      originalId,
    ]);
    if (!orig || orig.exclude_reason === 'reversed') return;
    const closed = this.periodRow(orig.period_id)?.status === 'closed';
    if (closed) {
      this.db.run(
        "UPDATE statement_rows SET state = 'parked', exclude_reason = NULL, park_reason = 'reversal_original_closed', note = ? WHERE id = ?",
        [
          `Reverses receipt ${orig.receipt}, which is in a closed period. Reopen that period to apply it.`,
          reversalRowId,
        ],
      );
      this.db.run(
        'INSERT INTO exceptions (row_id, kind, detail) VALUES (?, ?, ?) ON CONFLICT(row_id) DO NOTHING',
        [reversalRowId, 'reversal_original_closed', 'Original payment is in a closed period.'],
      );
      return;
    }
    this.recordDecision(
      originalId,
      'reverse',
      null,
      null,
      'system',
      `Reversed by receipt ${reversalReceipt}.`,
    );
    this.db.run('DELETE FROM matches WHERE row_id = ?', [originalId]);
    this.db.run(
      "UPDATE statement_rows SET state = 'excluded', exclude_reason = 'reversed', note = ?, locked = 1 WHERE id = ?",
      [`Reversed by ${reversalReceipt}. The pair nets to zero.`, originalId],
    );
    this.db.run('UPDATE exceptions SET resolved = 1 WHERE row_id = ?', [originalId]);
  }

  // ---- importing what is owed ----------------------------------------------------------------

  private owedMapping(m: OwedImportRequest['mapping']): OwedMapping {
    const clean: OwedMapping['columns'] = {};
    for (const f of OWED_FIELDS) {
      const v = m.columns[f];
      if (v !== undefined && v !== null) clean[f] = v;
    }
    return { columns: clean, dateFormat: m.dateFormat };
  }

  previewOwed(file: FileInput, mapping: OwedImportRequest['mapping']): OwedPreview {
    const t = this.readTable(file);
    const m = this.owedMapping(mapping);
    const problems = validateOwedMapping(m, t.rows[0]?.length ?? 0);
    if (problems.length > 0) {
      return {
        problems,
        rows: 0,
        accounts: 0,
        issues: [],
        issueCount: 0,
        totalCents: 0,
        collidingKeys: [],
        newAccounts: 0,
        newInvoices: 0,
        existingInvoices: 0,
      };
    }
    const parsed = parseOwed(t.rows, m);
    const have = new Set(
      this.db
        .all<{ account_no: string }>('SELECT account_no FROM accounts')
        .map((a) => a.account_no),
    );
    const haveInv = new Set(
      this.db
        .all<{ number: string }>('SELECT number FROM invoices')
        .map((i) => i.number.toUpperCase()),
    );
    const accountNos = new Set(parsed.rows.map((r) => r.accountNo));
    return {
      problems,
      rows: parsed.rows.length,
      accounts: parsed.accounts,
      issues: parsed.issues
        .slice(0, 50)
        .map((i) => ({ lineNo: i.lineNo, message: i.message, raw: i.raw })),
      issueCount: parsed.issues.length,
      totalCents: parsed.totalCents,
      collidingKeys: parsed.collidingKeys.slice(0, 20),
      newAccounts: [...accountNos].filter((a) => !have.has(a)).length,
      newInvoices: parsed.rows.filter((r) => !haveInv.has(r.invoice.toUpperCase())).length,
      existingInvoices: parsed.rows.filter((r) => haveInv.has(r.invoice.toUpperCase())).length,
    };
  }

  async importOwed(req: OwedImportRequest): Promise<OwedImportResult> {
    const t = this.readTable(req.file);
    const m = this.owedMapping(req.mapping);
    const problems = validateOwedMapping(m, t.rows[0]?.length ?? 0);
    if (problems.length > 0)
      throw new AppError(
        'bad_mapping',
        problems[0]?.message ?? 'The column choices are not complete.',
      );
    const checksum = await sha256(req.file.bytes);
    const prior = this.db.get<{ created_at: number }>(
      "SELECT created_at FROM imports WHERE kind = 'owed' AND checksum = ?",
      [checksum],
    );
    if (prior)
      throw new AppError(
        'duplicate_file',
        `This exact list was already loaded on ${formatNairobi(prior.created_at)}.`,
      );
    const parsed = parseOwed(t.rows, m);
    if (parsed.rows.length === 0)
      throw new AppError('bad_file', 'No invoice could be read with these column choices.');
    if (parsed.issues.length > 0 && !req.acceptRejected) {
      throw new AppError(
        'needs_ack',
        `${parsed.issues.length} row${parsed.issues.length === 1 ? '' : 's'} could not be read. Review them, then choose to set them aside.`,
      );
    }
    const result = this.db.tx(() => {
      const now = this.now();
      this.db.run(
        `INSERT INTO imports (kind, period_id, filename, checksum, bytes, row_count, rejected_count, rejected_json, total_cents, mapping_json, created_at)
         VALUES ('owed', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          req.file.name.slice(0, 200),
          checksum,
          req.file.bytes.length,
          parsed.rows.length,
          parsed.issues.length,
          JSON.stringify(
            parsed.issues
              .slice(0, 500)
              .map((i) => ({ lineNo: i.lineNo, message: i.message, raw: i.raw })),
          ),
          parsed.totalCents,
          JSON.stringify(m),
          now,
        ],
      );
      const importId = this.db.lastId();
      const accountIds = new Map<string, number>();
      for (const a of this.db.all<{ id: number; account_no: string }>(
        'SELECT id, account_no FROM accounts',
      ))
        accountIds.set(a.account_no, a.id);
      let accounts = 0;
      let invoices = 0;
      let skipped = 0;
      for (const r of parsed.rows) {
        let accountId = accountIds.get(r.accountNo);
        if (accountId === undefined) {
          this.db.run('INSERT INTO customers (name, created_at) VALUES (?, ?)', [
            r.customer.slice(0, 120),
            now,
          ]);
          const customerId = this.db.lastId();
          this.db.run(
            'INSERT INTO accounts (account_no, customer_id, created_at) VALUES (?, ?, ?)',
            [r.accountNo.slice(0, 200), customerId, now],
          );
          accountId = this.db.lastId();
          accountIds.set(r.accountNo, accountId);
          accounts++;
        }
        if (this.db.get('SELECT 1 FROM invoices WHERE number = ?', [r.invoice])) {
          skipped++;
          continue;
        }
        this.db.run(
          'INSERT INTO invoices (account_id, number, amount_cents, due_day, import_id) VALUES (?, ?, ?, ?, ?)',
          [accountId, r.invoice.slice(0, 80), r.amountCents, r.dueDate, importId],
        );
        invoices++;
        // A phone given with the owed list is a known payer for that account.
      }
      const saved = toSaved(t.rows[0] ?? [], m.columns, m.dateFormat, 'nairobi');
      this.db.run(
        'INSERT INTO mappings (kind, signature, mapping_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(kind, signature) DO UPDATE SET mapping_json = excluded.mapping_json, updated_at = excluded.updated_at',
        ['owed', headerSignature(t.rows[0] ?? []), JSON.stringify(saved), now],
      );
      this.audit(
        this.operator(),
        'import_owed',
        `${req.file.name} ${checksum.slice(0, 12)} accounts=${accounts} invoices=${invoices} skipped=${skipped}`,
      );
      return {
        accounts,
        invoices,
        skippedExisting: skipped,
        rejected: parsed.issues.length,
        totalCents: parsed.totalCents,
      };
    });
    this.touch();
    return result;
  }

  // ---- matching ------------------------------------------------------------------------------

  private loadAccounts(): AccountRec[] {
    return this.db
      .all<{ id: number; account_no: string; name: string }>(
        'SELECT a.id, a.account_no, c.name FROM accounts a JOIN customers c ON c.id = a.customer_id ORDER BY a.id',
      )
      .map((a) => ({ id: a.id, accountNo: a.account_no, customerName: a.name }));
  }

  private loadOpenInvoices(): InvoiceRec[] {
    return this.db
      .all<{
        id: number;
        account_id: number;
        number: string;
        due_day: string;
        outstanding: number;
      }>(
        `SELECT i.id, i.account_id, i.number, i.due_day, i.amount_cents - COALESCE((SELECT SUM(s.cents) FROM splits s WHERE s.invoice_id = i.id), 0) AS outstanding
         FROM invoices i ORDER BY i.due_day, i.id`,
      )
      .filter((i) => i.outstanding > 0)
      .map((i) => ({
        id: i.id,
        accountId: i.account_id,
        number: i.number,
        outstandingCents: i.outstanding,
        dueDate: i.due_day,
      }));
  }

  private loadKnownPhones(): KnownPhone[] {
    return this.db
      .all<{ phone_key: string; account_id: number }>(
        `SELECT DISTINCT r.phone_key, m.account_id FROM matches m JOIN statement_rows r ON r.id = m.row_id WHERE r.phone_key IS NOT NULL`,
      )
      .map((p) => ({ phoneKey: p.phone_key, accountId: p.account_id }));
  }

  runMatching(onProgress?: Progress): MatchRunResult {
    const periodId = this.currentPeriodId();
    if (periodId === null) throw new AppError('no_period', 'Load a statement first.');
    const period = this.periodRow(periodId);
    if (period?.status === 'closed')
      throw new AppError(
        'period_closed',
        'This period is closed. Reopen it to run matching again.',
      );
    const accounts = this.loadAccounts();
    if (accounts.length === 0)
      throw new AppError(
        'no_accounts',
        'Load the list of accounts and invoices first. There is nothing to match against.',
      );
    const rows = this.db.all<RowRec>(
      `SELECT ${ROW_COLUMNS} FROM statement_rows r WHERE r.period_id = ? AND r.state IN ('new','unmatched','suggested') AND r.locked = 0 AND r.amount_cents > 0 ORDER BY r.completed_at, r.id`,
      [periodId],
    );
    const settings = this.getSettings();
    const invoices = this.loadOpenInvoices();
    const idx = buildIndex(accounts, invoices, this.loadKnownPhones(), settings);
    const open = new Map<number, OpenInvoice[]>();
    for (const inv of invoices) {
      const list = open.get(inv.accountId) ?? [];
      list.push({
        id: inv.id,
        number: inv.number,
        outstandingCents: inv.outstandingCents,
        dueDate: inv.dueDate,
      });
      open.set(inv.accountId, list);
    }
    const result: MatchRunResult = {
      processed: rows.length,
      matched: 0,
      suggested: 0,
      unmatched: 0,
      byRule: {},
      suggestedByRule: {},
    };
    this.db.tx(() => {
      const ids = rows.map((r) => r.id);
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500);
        this.db.exec(
          `DELETE FROM suggestions WHERE row_id IN (${chunk.map((n) => Number(n)).join(',')})`,
        );
      }
      rows.forEach((r, n) => {
        const outcome = matchPayment(
          {
            id: r.id,
            amountCents: r.amount_cents,
            completedAt: r.completed_at,
            account: r.account_raw,
            name: r.payer_name,
            phone: r.payer_phone,
          },
          idx,
        );
        outcome.candidates.forEach((c, rank) => {
          this.db.run(
            'INSERT INTO suggestions (row_id, account_id, rank, confidence, evidence_json) VALUES (?, ?, ?, ?, ?)',
            [r.id, c.accountId, rank, c.confidence, JSON.stringify(c.evidence)],
          );
        });
        if (outcome.state === 'matched' && outcome.accepted) {
          const a = outcome.accepted;
          const splits = allocate(r.amount_cents, open.get(a.accountId) ?? []);
          this.commitMatch(
            r.id,
            a.accountId,
            a.rule,
            a.confidence,
            a.reason,
            'auto',
            'auto_accept',
            splits,
            a.reason,
          );
          this.applyToOpen(open, a.accountId, splits);
          if ((a.confidence === 'exact' || a.confidence === 'strong') && r.phone_key) {
            const set = idx.byPhone.get(r.phone_key);
            if (set) set.add(a.accountId);
            else idx.byPhone.set(r.phone_key, new Set([a.accountId]));
          }
          result.matched++;
          result.byRule[a.rule] = (result.byRule[a.rule] ?? 0) + 1;
        } else {
          this.db.run('UPDATE statement_rows SET state = ?, note = ? WHERE id = ?', [
            outcome.state,
            outcome.note,
            r.id,
          ]);
          this.db.run(
            `INSERT INTO exceptions (row_id, kind, detail, resolved) VALUES (?, ?, ?, 0)
             ON CONFLICT(row_id) DO UPDATE SET kind = excluded.kind, detail = excluded.detail, resolved = 0`,
            [r.id, outcome.exceptionKind ?? 'doubtful', outcome.note],
          );
          if (outcome.state === 'suggested') {
            result.suggested++;
            const top = outcome.candidates[0]?.evidence[0]?.rule;
            if (top) result.suggestedByRule[top] = (result.suggestedByRule[top] ?? 0) + 1;
          } else result.unmatched++;
        }
        if (onProgress && (n % 500 === 0 || n === rows.length - 1))
          onProgress('Matching', n + 1, rows.length);
      });
      this.audit(
        this.operator(),
        'run_matching',
        `processed=${result.processed} matched=${result.matched} suggested=${result.suggested} unmatched=${result.unmatched}`,
      );
    });
    this.touch();
    return result;
  }

  private applyToOpen(open: Map<number, OpenInvoice[]>, accountId: number, splits: Split[]): void {
    const list = open.get(accountId);
    if (!list) return;
    for (const s of splits) {
      if (s.invoiceId === null) continue;
      const inv = list.find((i) => i.id === s.invoiceId);
      if (inv) inv.outstandingCents -= s.cents;
    }
    open.set(
      accountId,
      list.filter((i) => i.outstandingCents > 0),
    );
  }

  private recordDecision(
    rowId: number,
    action: string,
    accountId: number | null,
    payload: unknown,
    who: string,
    why: string,
  ): number {
    this.db.run(
      'INSERT INTO decisions (row_id, action, account_id, payload_json, who, why, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [
        rowId,
        action,
        accountId,
        payload === null ? null : JSON.stringify(payload),
        who,
        why.slice(0, 500),
        this.now(),
      ],
    );
    return this.db.lastId();
  }

  /** The one place a payment becomes matched: a decision, a match, its splits and the row state, together. */
  private commitMatch(
    rowId: number,
    accountId: number,
    rule: string,
    confidence: Confidence,
    reason: string,
    decidedBy: string,
    action: string,
    splits: Split[],
    why: string,
  ): void {
    const decisionId = this.recordDecision(rowId, action, accountId, { splits }, decidedBy, why);
    this.db.run(
      "UPDATE statement_rows SET state = 'unmatched' WHERE id = ? AND state IN ('parked')",
      [rowId],
    );
    this.db.run(
      'INSERT INTO matches (row_id, account_id, rule, confidence, reason, decided_by, decision_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [rowId, accountId, rule, confidence, reason.slice(0, 600), decidedBy, decisionId, this.now()],
    );
    const matchId = this.db.lastId();
    for (const s of splits)
      this.db.run('INSERT INTO splits (match_id, invoice_id, cents, reason) VALUES (?, ?, ?, ?)', [
        matchId,
        s.invoiceId,
        s.cents,
        s.reason.slice(0, 300),
      ]);
    this.db.run(
      "UPDATE statement_rows SET state = 'matched', note = ?, exclude_reason = NULL WHERE id = ?",
      [reason.slice(0, 600), rowId],
    );
    this.db.run('UPDATE exceptions SET resolved = 1 WHERE row_id = ?', [rowId]);
  }

  // ---- review queue --------------------------------------------------------------------------

  private viewWhere(view: RowQuery['view']): string {
    switch (view) {
      case 'review':
        return "r.state IN ('new','unmatched','suggested')";
      case 'suggested':
        return "r.state = 'suggested'";
      case 'unmatched':
        return "r.state IN ('new','unmatched')";
      case 'parked':
        return "r.state = 'parked'";
      case 'matched':
        return "r.state = 'matched'";
      case 'excluded':
        return "r.state = 'excluded'";
      default:
        return '1 = 1';
    }
  }

  private rowFilter(
    q: Pick<RowQuery, 'view' | 'search' | 'confidence' | 'excludeReason'>,
    periodId: number,
  ): { where: string; params: Param[] } {
    const parts = ['r.period_id = ?', this.viewWhere(q.view)];
    const params: Param[] = [periodId];
    const s = q.search.trim().slice(0, 100);
    if (s !== '') {
      const like = `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      parts.push(
        "(r.receipt LIKE ? ESCAPE '\\' OR r.account_raw LIKE ? ESCAPE '\\' OR r.payer_name LIKE ? ESCAPE '\\' OR r.details LIKE ? ESCAPE '\\')",
      );
      params.push(like, like, like, like);
    }
    if (q.confidence) {
      parts.push('(SELECT confidence FROM suggestions g WHERE g.row_id = r.id AND g.rank = 0) = ?');
      params.push(q.confidence);
    }
    if (q.excludeReason) {
      parts.push('r.exclude_reason = ?');
      params.push(q.excludeReason);
    }
    return { where: parts.join(' AND '), params };
  }

  private toItem(r: ItemRec): RowItem {
    let topRule: RuleId | null = null;
    if (r.top_ev) {
      try {
        topRule = ((JSON.parse(r.top_ev) as Evidence[])[0]?.rule as RuleId | undefined) ?? null;
      } catch {
        topRule = null;
      }
    }
    return {
      id: r.id,
      receipt: r.receipt,
      completedAt: r.completed_at,
      amountCents: r.amount_cents,
      account: r.account_raw,
      name: r.payer_name,
      phone: r.payer_phone,
      state: r.state,
      excludeReason: r.exclude_reason,
      note: r.note,
      topAccountNo: r.top_account,
      topCustomer: r.top_customer,
      topConfidence: r.top_conf,
      topRule,
      matchedAccountNo: r.m_account,
      matchedCustomer: r.m_customer,
      decidedBy: r.m_by,
    };
  }

  private static readonly ITEM_SQL = `SELECT ${ROW_COLUMNS},
      (SELECT a.account_no FROM suggestions g JOIN accounts a ON a.id = g.account_id WHERE g.row_id = r.id AND g.rank = 0) AS top_account,
      (SELECT c.name FROM suggestions g JOIN accounts a ON a.id = g.account_id JOIN customers c ON c.id = a.customer_id WHERE g.row_id = r.id AND g.rank = 0) AS top_customer,
      (SELECT g.confidence FROM suggestions g WHERE g.row_id = r.id AND g.rank = 0) AS top_conf,
      (SELECT g.evidence_json FROM suggestions g WHERE g.row_id = r.id AND g.rank = 0) AS top_ev,
      (SELECT a.account_no FROM matches m JOIN accounts a ON a.id = m.account_id WHERE m.row_id = r.id) AS m_account,
      (SELECT c.name FROM matches m JOIN accounts a ON a.id = m.account_id JOIN customers c ON c.id = a.customer_id WHERE m.row_id = r.id) AS m_customer,
      (SELECT m.decided_by FROM matches m WHERE m.row_id = r.id) AS m_by
    FROM statement_rows r`;

  listRows(q: RowQuery): RowPage {
    const periodId = this.currentPeriodId();
    const pageSize = Math.min(Math.max(Math.floor(q.pageSize) || 50, 1), 200);
    const page = Math.max(Math.floor(q.page) || 0, 0);
    if (periodId === null) return { items: [], total: 0, page, pageSize, ids: [] };
    const { where, params } = this.rowFilter(q, periodId);
    const order =
      q.view === 'matched' || q.view === 'all' || q.view === 'excluded'
        ? 'r.completed_at, r.id'
        : 'ABS(r.amount_cents) DESC, r.id';
    const ids = this.db
      .all<{ id: number }>(
        `SELECT r.id FROM statement_rows r WHERE ${where} ORDER BY ${order}`,
        params,
      )
      .map((x) => x.id);
    const slice = ids.slice(page * pageSize, page * pageSize + pageSize);
    const items = slice
      .map((id) => this.db.get<ItemRec>(`${ReconService.ITEM_SQL} WHERE r.id = ?`, [id]))
      .filter((x) => x !== undefined)
      .map((x) => this.toItem(x));
    return { items, total: ids.length, page, pageSize, ids: ids.slice(0, 20_000) };
  }

  viewCounts(): ViewCounts {
    const periodId = this.currentPeriodId();
    const zero: ViewCounts = {
      review: 0,
      suggested: 0,
      unmatched: 0,
      parked: 0,
      matched: 0,
      excluded: 0,
      all: 0,
    };
    if (periodId === null) return zero;
    const n = (v: RowQuery['view']) =>
      this.db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM statement_rows r WHERE r.period_id = ? AND ${this.viewWhere(v)}`,
        [periodId],
      )?.n ?? 0;
    return {
      review: n('review'),
      suggested: n('suggested'),
      unmatched: n('unmatched'),
      parked: n('parked'),
      matched: n('matched'),
      excluded: n('excluded'),
      all: n('all'),
    };
  }

  private accountInvoices(accountId: number): InvoiceInfo[] {
    return this.db
      .all<{ id: number; number: string; due_day: string; amount_cents: number; paid: number }>(
        `SELECT i.id, i.number, i.due_day, i.amount_cents, COALESCE((SELECT SUM(s.cents) FROM splits s WHERE s.invoice_id = i.id), 0) AS paid
         FROM invoices i WHERE i.account_id = ? ORDER BY i.due_day, i.id`,
        [accountId],
      )
      .map((i) => ({
        id: i.id,
        number: i.number,
        dueDay: i.due_day,
        amountCents: i.amount_cents,
        outstandingCents: i.amount_cents - i.paid,
      }));
  }

  private accountCredit(accountId: number): number {
    return (
      this.db.get<{ n: number }>(
        'SELECT COALESCE(SUM(cents), 0) AS n FROM credits WHERE account_id = ?',
        [accountId],
      )?.n ?? 0
    );
  }

  private plan(amountCents: number, accountId: number): CandidateInfo['plan'] {
    const open = this.accountInvoices(accountId)
      .filter((i) => i.outstandingCents > 0)
      .map<OpenInvoice>((i) => ({
        id: i.id,
        number: i.number,
        outstandingCents: i.outstandingCents,
        dueDate: i.dueDay,
      }));
    return allocate(amountCents, open).map((s) => ({
      invoiceId: s.invoiceId,
      number: open.find((o) => o.id === s.invoiceId)?.number ?? null,
      cents: s.cents,
      reason: s.reason,
    }));
  }

  getRow(rowId: number): RowDetail {
    const raw = this.db.get<ItemRec>(`${ReconService.ITEM_SQL} WHERE r.id = ?`, [rowId]);
    if (!raw) throw new AppError('not_found', 'That payment is not in the database.');
    const item = this.toItem(raw);
    const candidates: CandidateInfo[] = this.db
      .all<{
        account_id: number;
        account_no: string;
        name: string;
        confidence: Confidence;
        evidence_json: string;
      }>(
        `SELECT g.account_id, a.account_no, c.name, g.confidence, g.evidence_json FROM suggestions g JOIN accounts a ON a.id = g.account_id JOIN customers c ON c.id = a.customer_id
         WHERE g.row_id = ? ORDER BY g.rank LIMIT 8`,
        [rowId],
      )
      .map((g) => ({
        accountId: g.account_id,
        accountNo: g.account_no,
        customer: g.name,
        confidence: g.confidence,
        evidence: JSON.parse(g.evidence_json) as Evidence[],
        invoices: this.accountInvoices(g.account_id),
        creditCents: this.accountCredit(g.account_id),
        plan: raw.amount_cents > 0 ? this.plan(raw.amount_cents, g.account_id) : [],
      }));
    const m = this.db.get<{
      id: number;
      account_id: number;
      account_no: string;
      name: string;
      rule: string;
      confidence: Confidence;
      reason: string;
      decided_by: string;
    }>(
      'SELECT m.id, m.account_id, a.account_no, c.name, m.rule, m.confidence, m.reason, m.decided_by FROM matches m JOIN accounts a ON a.id = m.account_id JOIN customers c ON c.id = a.customer_id WHERE m.row_id = ?',
      [rowId],
    );
    const match = m
      ? {
          accountId: m.account_id,
          accountNo: m.account_no,
          customer: m.name,
          rule: m.rule,
          confidence: m.confidence,
          reason: m.reason,
          decidedBy: m.decided_by,
          splits: this.db
            .all<{
              invoice_id: number | null;
              number: string | null;
              cents: number;
              reason: string;
            }>(
              'SELECT s.invoice_id, i.number, s.cents, s.reason FROM splits s LEFT JOIN invoices i ON i.id = s.invoice_id WHERE s.match_id = ? ORDER BY s.id',
              [m.id],
            )
            .map((s) => ({
              invoiceId: s.invoice_id,
              number: s.number,
              cents: s.cents,
              reason: s.reason,
            })),
        }
      : null;
    const history: DecisionInfo[] = this.db
      .all<{
        id: number;
        action: string;
        account_no: string | null;
        who: string;
        why: string;
        at: number;
      }>(
        'SELECT d.id, d.action, a.account_no, d.who, d.why, d.at FROM decisions d LEFT JOIN accounts a ON a.id = d.account_id WHERE d.row_id = ? ORDER BY d.id',
        [rowId],
      )
      .map((d) => ({
        id: d.id,
        action: d.action,
        accountNo: d.account_no,
        who: d.who,
        why: d.why,
        at: d.at,
      }));
    const link =
      raw.link_row_id === null
        ? null
        : (this.db.get<{ receipt: string }>('SELECT receipt FROM statement_rows WHERE id = ?', [
            raw.link_row_id,
          ])?.receipt ?? null);
    return {
      item,
      details: raw.details,
      statusRaw: raw.status_raw,
      line: raw.line_no,
      candidates,
      match,
      history,
      periodClosed: this.periodRow(raw.period_id)?.status === 'closed',
      linkedReceipt: link,
    };
  }

  searchAccounts(text: string): AccountOption[] {
    const s = text.trim().slice(0, 60);
    if (s === '') return [];
    const like = `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    return this.db
      .all<{ id: number; account_no: string; name: string }>(
        "SELECT a.id, a.account_no, c.name FROM accounts a JOIN customers c ON c.id = a.customer_id WHERE a.account_no LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' ORDER BY a.account_no LIMIT 12",
        [like, like],
      )
      .map((a) => ({ id: a.id, accountNo: a.account_no, customer: a.name }));
  }

  // ---- decisions -----------------------------------------------------------------------------

  decide(cmd: DecideCommand): RowDetail {
    const why = cmd.why.trim();
    if (why.length < 1)
      throw new AppError('invalid', 'Say why, in a few words. It is kept in the decision log.');
    if (why.length > 400) throw new AppError('invalid', 'Keep the reason under 400 characters.');
    const who = this.operator();
    this.db.tx(() => {
      const row = this.db.get<RowRec>(
        `SELECT ${ROW_COLUMNS} FROM statement_rows r WHERE r.id = ?`,
        [cmd.rowId],
      );
      if (!row) throw new AppError('not_found', 'That payment is not in the database.');
      if (this.periodRow(row.period_id)?.status === 'closed')
        throw new AppError(
          'period_closed',
          'This period is closed. Reopen it, with a reason, to change it.',
        );
      switch (cmd.kind) {
        case 'accept':
        case 'choose_account':
        case 'split': {
          if (row.amount_cents <= 0)
            throw new AppError('invalid', 'Only money received can be matched to a customer.');
          if (row.state === 'matched')
            throw new AppError('row_not_open', 'This payment is already matched. Undo that first.');
          if (!['new', 'unmatched', 'suggested', 'parked'].includes(row.state))
            throw new AppError(
              'row_not_open',
              'This payment is not open for matching. Undo that decision first.',
            );
          const acct = this.db.get<{ id: number; account_no: string }>(
            'SELECT id, account_no FROM accounts WHERE id = ?',
            [cmd.accountId],
          );
          if (!acct) throw new AppError('not_found', 'That account does not exist.');
          const open = this.accountInvoices(acct.id)
            .filter((i) => i.outstandingCents > 0)
            .map<OpenInvoice>((i) => ({
              id: i.id,
              number: i.number,
              outstandingCents: i.outstandingCents,
              dueDate: i.dueDay,
            }));
          let splits: Split[];
          let rule = 'person';
          let confidence: Confidence = 'weak';
          let reason: string;
          if (cmd.kind === 'split') {
            const check = validateSplits(row.amount_cents, cmd.splits, open);
            if (!check.ok) throw new AppError('invalid', check.message);
            splits = cmd.splits.map((s) => ({
              invoiceId: s.invoiceId,
              cents: s.cents,
              reason: `Placed by ${who}.`,
            }));
          } else {
            splits = allocate(row.amount_cents, open);
          }
          if (cmd.kind === 'accept') {
            const sug = this.db.get<{ confidence: Confidence; evidence_json: string }>(
              'SELECT confidence, evidence_json FROM suggestions WHERE row_id = ? AND account_id = ?',
              [row.id, acct.id],
            );
            if (!sug)
              throw new AppError(
                'invalid',
                'That account was not suggested for this payment. Use “Choose another account”.',
              );
            const ev = JSON.parse(sug.evidence_json) as Evidence[];
            rule = ev[0]?.rule ?? 'person';
            confidence = sug.confidence;
            reason = `${ev.map((e) => e.text).join(' ')} Accepted by ${who}: ${why}`;
          } else {
            reason = `Chosen by ${who}: ${why}`;
          }
          this.commitMatch(
            row.id,
            acct.id,
            rule,
            confidence,
            reason,
            who,
            cmd.kind === 'accept' ? 'accept' : cmd.kind,
            splits,
            why,
          );
          this.db.run('UPDATE statement_rows SET locked = 1 WHERE id = ?', [row.id]);
          break;
        }
        case 'park':
          if (!['new', 'unmatched', 'suggested'].includes(row.state))
            throw new AppError('row_not_open', 'Only an undecided payment can be parked.');
          this.recordDecision(row.id, 'park', null, null, who, why);
          this.db.run(
            "UPDATE statement_rows SET state = 'parked', park_reason = 'parked_by_person', note = ?, locked = 1 WHERE id = ?",
            [`Parked by ${who}: ${why}`, row.id],
          );
          this.db.run(
            'INSERT INTO exceptions (row_id, kind, detail, resolved) VALUES (?, ?, ?, 0) ON CONFLICT(row_id) DO UPDATE SET kind = excluded.kind, detail = excluded.detail, resolved = 0',
            [row.id, 'parked_by_person', why],
          );
          break;
        case 'not_ours':
          if (!['new', 'unmatched', 'suggested', 'parked'].includes(row.state))
            throw new AppError(
              'row_not_open',
              'Only an undecided or parked payment can be marked as not ours.',
            );
          this.recordDecision(row.id, 'not_ours', null, null, who, why);
          this.db.run(
            "UPDATE statement_rows SET state = 'excluded', exclude_reason = 'not_ours', park_reason = NULL, note = ?, locked = 1 WHERE id = ?",
            [`Marked as not ours by ${who}: ${why}`, row.id],
          );
          this.db.run('UPDATE exceptions SET resolved = 1 WHERE row_id = ?', [row.id]);
          break;
        case 'unmatch': {
          const undoable =
            row.state === 'matched' ||
            row.state === 'parked' ||
            (row.state === 'excluded' && row.exclude_reason === 'not_ours');
          if (!undoable)
            throw new AppError('row_not_open', 'There is nothing to undo on this payment.');
          this.recordDecision(row.id, 'unmatch', null, null, who, why);
          this.db.run('DELETE FROM matches WHERE row_id = ?', [row.id]);
          const hasSuggestions =
            (this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM suggestions WHERE row_id = ?', [
              row.id,
            ])?.n ?? 0) > 0;
          this.db.run(
            'UPDATE statement_rows SET state = ?, exclude_reason = NULL, park_reason = NULL, note = ?, locked = 1 WHERE id = ?',
            [hasSuggestions ? 'suggested' : 'unmatched', `Undone by ${who}: ${why}`, row.id],
          );
          this.db.run(
            'INSERT INTO exceptions (row_id, kind, detail, resolved) VALUES (?, ?, ?, 0) ON CONFLICT(row_id) DO UPDATE SET kind = excluded.kind, detail = excluded.detail, resolved = 0',
            [row.id, 'undone', why],
          );
          break;
        }
      }
    });
    this.touch();
    return this.getRow(cmd.rowId);
  }

  /**
   * Accepts the best suggestion for every filtered row where one account clearly leads: it is the only candidate, or its
   * confidence is higher than the runner-up's. The rest are left for a person.
   */
  bulkAccept(q: Pick<RowQuery, 'view' | 'search' | 'confidence'>, why: string): BulkResult {
    const periodId = this.currentPeriodId();
    if (periodId === null) return { accepted: 0, skipped: 0, skippedReason: '' };
    const { where, params } = this.rowFilter(
      { ...q, view: 'suggested', excludeReason: null },
      periodId,
    );
    const ids = this.db
      .all<{ id: number }>(`SELECT r.id FROM statement_rows r WHERE ${where} ORDER BY r.id`, params)
      .map((r) => r.id);
    const order = ['weak', 'plausible', 'strong', 'exact'];
    let accepted = 0;
    let skipped = 0;
    for (const id of ids) {
      const sugg = this.db.all<{ account_id: number; confidence: Confidence }>(
        'SELECT account_id, confidence FROM suggestions WHERE row_id = ? ORDER BY rank LIMIT 2',
        [id],
      );
      const top = sugg[0];
      const second = sugg[1];
      if (!top || (second && order.indexOf(second.confidence) >= order.indexOf(top.confidence))) {
        skipped++;
        continue;
      }
      this.decide({ kind: 'accept', rowId: id, accountId: top.account_id, why });
      accepted++;
    }
    return {
      accepted,
      skipped,
      skippedReason:
        skipped > 0
          ? 'No clear leader: two accounts fit about equally well, or none was suggested.'
          : '',
    };
  }

  // ---- reports -------------------------------------------------------------------------------

  private reconRows(periodId: number): ReconRow[] {
    return this.db
      .all<{
        id: number;
        amount_cents: number;
        state: RowState;
        exclude_reason: ExcludeReason | null;
        decided_by: string | null;
      }>(
        'SELECT r.id, r.amount_cents, r.state, r.exclude_reason, (SELECT m.decided_by FROM matches m WHERE m.row_id = r.id) AS decided_by FROM statement_rows r WHERE r.period_id = ?',
        [periodId],
      )
      .map((r) => ({
        id: r.id,
        amountCents: r.amount_cents,
        state: r.state,
        excludeReason: r.exclude_reason,
        decidedBy: r.decided_by,
      }));
  }

  /** Checks the stored data against the invariants. A non-empty answer means nothing should be trusted until it is explained. */
  verifyIntegrity(periodId?: number): string[] {
    const problems: string[] = [];
    const scope = periodId === undefined ? '' : ' AND r.period_id = ?';
    const p: Param[] = periodId === undefined ? [] : [periodId];
    const sums = this.db.all<{ id: number; amount: number; placed: number }>(
      `SELECT r.id, r.amount_cents AS amount, COALESCE((SELECT SUM(s.cents) FROM matches m JOIN splits s ON s.match_id = m.id WHERE m.row_id = r.id), 0) AS placed
       FROM statement_rows r WHERE r.state = 'matched'${scope}`,
      p,
    );
    for (const s of sums)
      if (s.amount !== s.placed)
        problems.push(`Payment ${s.id}: placed ${s.placed} of ${s.amount} cents.`);
    const orphan =
      this.db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM statement_rows r WHERE r.state = 'matched' AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.row_id = r.id)${scope}`,
        p,
      )?.n ?? 0;
    if (orphan > 0) problems.push(`${orphan} matched payment(s) have no match record.`);
    const stray =
      this.db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM matches m JOIN statement_rows r ON r.id = m.row_id WHERE r.state <> 'matched'${scope}`,
        p,
      )?.n ?? 0;
    if (stray > 0)
      problems.push(`${stray} match record(s) belong to payments that are not matched.`);
    const over = this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM invoices i WHERE i.amount_cents < COALESCE((SELECT SUM(s.cents) FROM splits s WHERE s.invoice_id = i.id), 0)`,
    )?.n;
    if (over) problems.push(`${over} invoice(s) are paid beyond their amount.`);
    return problems;
  }

  async reconciliation(): Promise<ReconciliationView> {
    const periodId = this.currentPeriodId();
    if (periodId === null) throw new AppError('no_period', 'Load a statement first.');
    const period = this.periodRow(periodId) as PeriodInfo;
    const integrity = this.verifyIntegrity(periodId);
    if (integrity.length > 0)
      throw new AppError(
        'integrity',
        'The stored data does not agree with itself, so no reconciliation is shown.',
        integrity,
      );
    const rows = this.reconRows(periodId);
    let rec;
    try {
      rec = buildReconciliation(rows);
    } catch (e) {
      if (e instanceof ReconciliationImbalance)
        throw new AppError(
          'imbalance',
          'The totals do not add up to the statement, so no reconciliation is shown.',
          { total: e.totalCents, buckets: e.bucketsCents },
        );
      throw e;
    }
    const imports = this.db
      .all<{
        filename: string;
        checksum: string;
        row_count: number;
        total_cents: number;
        created_at: number;
      }>(
        "SELECT filename, checksum, row_count, total_cents, created_at FROM imports WHERE kind = 'statement' AND period_id = ? ORDER BY id",
        [periodId],
      )
      .map((i) => ({
        filename: i.filename,
        checksum: i.checksum,
        rowCount: i.row_count,
        totalCents: i.total_cents,
        createdAt: i.created_at,
      }));
    const control = this.db.all<{ total_cents: number; control_total_cents: number | null }>(
      "SELECT total_cents, control_total_cents FROM imports WHERE kind = 'statement' AND period_id = ? AND control_total_cents IS NOT NULL",
      [periodId],
    );
    const received = rows
      .filter((r) => r.amountCents > 0 && r.excludeReason !== 'duplicate')
      .reduce((s, r) => s + r.amountCents, 0);
    const dup = rows
      .filter((r) => r.excludeReason === 'duplicate')
      .reduce((s, r) => s + r.amountCents, 0);
    const invoices = this.db.all<{ due_day: string; outstanding: number }>(
      `SELECT i.due_day, i.amount_cents - COALESCE((SELECT SUM(s.cents) FROM splits s WHERE s.invoice_id = i.id), 0) AS outstanding FROM invoices i`,
    );
    const asOf = period.endDay;
    const credits = this.db
      .all<{ account_no: string; name: string; cents: number }>(
        `SELECT a.account_no, c.name, SUM(cr.cents) AS cents FROM credits cr JOIN accounts a ON a.id = cr.account_id JOIN customers c ON c.id = a.customer_id
         JOIN statement_rows r ON r.id = cr.row_id WHERE r.period_id = ? GROUP BY cr.account_id ORDER BY cents DESC LIMIT 100`,
        [periodId],
      )
      .map((c) => ({ accountNo: c.account_no, customer: c.name, cents: c.cents }));
    const byRule = this.db
      .all<{ rule: string; n: number; cents: number }>(
        `SELECT m.rule, COUNT(*) AS n, SUM(r.amount_cents) AS cents FROM matches m JOIN statement_rows r ON r.id = m.row_id WHERE r.period_id = ? GROUP BY m.rule ORDER BY cents DESC`,
        [periodId],
      )
      .map((x) => ({ rule: x.rule, rows: x.n, cents: x.cents }));
    return {
      period,
      totalCents: rec.totalCents,
      rowCount: rec.rowCount,
      buckets: rec.buckets,
      counts: rec.counts,
      unexplainedCents: rec.unexplainedCents,
      receivedCents: received,
      duplicateCents: dup,
      controlDifferenceCents:
        control.length === 0
          ? null
          : control.reduce((s, c) => s + (c.total_cents - (c.control_total_cents as number)), 0),
      ageing: ageing(
        invoices.map((i) => ({ dueDate: i.due_day, outstandingCents: i.outstanding })),
        asOf,
      ),
      ageingAsOf: asOf,
      credits,
      byRule,
      imports,
      integrityProblems: integrity,
      changes: this.changes(period),
    };
  }

  private changes(period: PeriodInfo): ChangesView | null {
    const prev = this.db.get<{ id: number; label: string }>(
      'SELECT id, label FROM periods WHERE start_day < ? ORDER BY start_day DESC LIMIT 1',
      [period.startDay],
    );
    if (!prev) return null;
    const a = buildReconciliation(this.reconRows(prev.id));
    const b = buildReconciliation(this.reconRows(period.id));
    return {
      previousLabel: prev.label,
      rowsPrevious: a.rowCount,
      rowsCurrent: b.rowCount,
      items: [
        {
          label: 'Matched on their own',
          previousCents: a.buckets.matchedAuto,
          currentCents: b.buckets.matchedAuto,
        },
        {
          label: 'Matched after review',
          previousCents: a.buckets.matchedReviewed,
          currentCents: b.buckets.matchedReviewed,
        },
        { label: 'Parked', previousCents: a.buckets.parked, currentCents: b.buckets.parked },
        {
          label: 'Awaiting a decision',
          previousCents: a.buckets.awaiting,
          currentCents: b.buckets.awaiting,
        },
        { label: 'Excluded', previousCents: a.buckets.excluded, currentCents: b.buckets.excluded },
      ],
    };
  }

  /** How the current period's payments were settled, read from the stored data so it survives a reload. */
  matchSummary(): MatchSummary {
    const periodId = this.currentPeriodId();
    const empty: MatchSummary = {
      acceptedByRule: [],
      suggestedByRule: [],
      unmatched: 0,
      parked: 0,
      excluded: 0,
      reviewed: 0,
      payments: 0,
    };
    if (periodId === null) return empty;
    const n = (sql: string) => this.db.get<{ n: number }>(sql, [periodId])?.n ?? 0;
    return {
      acceptedByRule: this.db
        .all<{ rule: string; n: number }>(
          "SELECT m.rule, COUNT(*) AS n FROM matches m JOIN statement_rows r ON r.id = m.row_id WHERE r.period_id = ? AND m.decided_by = 'auto' GROUP BY m.rule",
          [periodId],
        )
        .map((x) => ({ rule: x.rule, rows: x.n })),
      suggestedByRule: this.db
        .all<{ rule: string | null; n: number }>(
          `SELECT json_extract(g.evidence_json, '$[0].rule') AS rule, COUNT(*) AS n FROM suggestions g JOIN statement_rows r ON r.id = g.row_id
           WHERE r.period_id = ? AND r.state = 'suggested' AND g.rank = 0 GROUP BY rule`,
          [periodId],
        )
        .map((x) => ({ rule: x.rule ?? 'unknown', rows: x.n })),
      unmatched: n(
        "SELECT COUNT(*) AS n FROM statement_rows WHERE period_id = ? AND state IN ('new','unmatched')",
      ),
      parked: n(
        "SELECT COUNT(*) AS n FROM statement_rows WHERE period_id = ? AND state = 'parked'",
      ),
      excluded: n(
        "SELECT COUNT(*) AS n FROM statement_rows WHERE period_id = ? AND state = 'excluded'",
      ),
      reviewed: n(
        "SELECT COUNT(*) AS n FROM matches m JOIN statement_rows r ON r.id = m.row_id WHERE r.period_id = ? AND m.decided_by <> 'auto'",
      ),
      payments: n(
        'SELECT COUNT(*) AS n FROM statement_rows WHERE period_id = ? AND amount_cents > 0',
      ),
    };
  }

  customerLines(search: string, page: number): { items: CustomerLine[]; total: number } {
    const s = search.trim().slice(0, 60);
    const like = `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const where =
      s === '' ? '1 = 1' : "(a.account_no LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')";
    const params: Param[] = s === '' ? [] : [like, like];
    const total =
      this.db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM accounts a JOIN customers c ON c.id = a.customer_id WHERE ${where}`,
        params,
      )?.n ?? 0;
    const items = this.db
      .all<{
        id: number;
        account_no: string;
        name: string;
        owed: number;
        paid: number;
        credit: number;
      }>(
        `SELECT a.id, a.account_no, c.name,
           COALESCE((SELECT SUM(i.amount_cents) FROM invoices i WHERE i.account_id = a.id), 0) AS owed,
           COALESCE((SELECT SUM(s.cents) FROM splits s JOIN invoices i ON i.id = s.invoice_id WHERE i.account_id = a.id), 0) AS paid,
           COALESCE((SELECT SUM(cents) FROM credits cr WHERE cr.account_id = a.id), 0) AS credit
         FROM accounts a JOIN customers c ON c.id = a.customer_id WHERE ${where} ORDER BY a.account_no LIMIT 25 OFFSET ?`,
        [...params, Math.max(0, Math.floor(page)) * 25],
      )
      .map((x) => ({
        id: x.id,
        accountNo: x.account_no,
        customer: x.name,
        outstandingCents: x.owed - x.paid,
        creditCents: x.credit,
        paidCents: x.paid,
      }));
    return { items, total };
  }

  customerStatement(accountId: number): CustomerStatement {
    const a = this.db.get<{ account_no: string; name: string }>(
      'SELECT a.account_no, c.name FROM accounts a JOIN customers c ON c.id = a.customer_id WHERE a.id = ?',
      [accountId],
    );
    if (!a) throw new AppError('not_found', 'That account does not exist.');
    const invoices = this.accountInvoices(accountId).map((i) => ({
      ...i,
      paidCents: i.amountCents - i.outstandingCents,
      splits: this.db
        .all<{ receipt: string; at: number; cents: number }>(
          'SELECT r.receipt, r.completed_at AS at, s.cents FROM splits s JOIN matches m ON m.id = s.match_id JOIN statement_rows r ON r.id = m.row_id WHERE s.invoice_id = ? ORDER BY r.completed_at',
          [i.id],
        )
        .map((s) => ({ receipt: s.receipt, at: s.at, cents: s.cents })),
    }));
    const payments = this.db
      .all<{ id: number; receipt: string; at: number; amount: number; rule: string; by: string }>(
        'SELECT r.id, r.receipt, r.completed_at AS at, r.amount_cents AS amount, m.rule, m.decided_by AS by FROM matches m JOIN statement_rows r ON r.id = m.row_id WHERE m.account_id = ? ORDER BY r.completed_at',
        [accountId],
      )
      .map((p) => ({
        rowId: p.id,
        receipt: p.receipt,
        at: p.at,
        amountCents: p.amount,
        rule: p.rule,
        decidedBy: p.by,
      }));
    return {
      accountNo: a.account_no,
      customer: a.name,
      invoices,
      creditCents: this.accountCredit(accountId),
      outstandingCents: invoices.reduce((s, i) => s + i.outstandingCents, 0),
      payments,
    };
  }

  // ---- exports -------------------------------------------------------------------------------

  exportCsv(kind: ExportKind, fullPhone: boolean): ExportFile {
    const periodId = this.currentPeriodId();
    if (periodId === null) throw new AppError('no_period', 'Load a statement first.');
    const period = this.periodRow(periodId) as PeriodInfo;
    const slug =
      period.label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'period';
    const phone = (p: string) => (fullPhone ? p : maskPhone(p));
    const n = (c: number): Cell => ({ n: centsToDecimal(c) });
    if (kind === 'matched') {
      const rows = this.db.all<{
        receipt: string;
        at: number;
        amount: number;
        phone: string;
        name: string;
        ref: string;
        account_no: string;
        customer: string;
        rule: string;
        confidence: string;
        by: string;
        reason: string;
        alloc: string | null;
      }>(
        `SELECT r.receipt, r.completed_at AS at, r.amount_cents AS amount, r.payer_phone AS phone, r.payer_name AS name, r.account_raw AS ref, a.account_no, c.name AS customer,
                m.rule, m.confidence, m.decided_by AS by, m.reason,
                (SELECT GROUP_CONCAT(COALESCE(i.number, 'credit') || ': ' || printf('%d.%02d', s.cents / 100, s.cents % 100), '; ') FROM splits s LEFT JOIN invoices i ON i.id = s.invoice_id WHERE s.match_id = m.id) AS alloc
         FROM matches m JOIN statement_rows r ON r.id = m.row_id JOIN accounts a ON a.id = m.account_id JOIN customers c ON c.id = a.customer_id WHERE r.period_id = ? ORDER BY r.completed_at, r.id`,
        [periodId],
      );
      const out: Cell[][] = [
        [
          'Receipt',
          'Completed (Nairobi)',
          'Amount KES',
          'Payer name',
          'Payer phone',
          'Reference typed',
          'Account',
          'Customer',
          'Rule',
          'Confidence',
          'Decided by',
          'Reason',
          'Applied to',
        ],
      ];
      for (const r of rows)
        out.push([
          r.receipt,
          formatNairobi(r.at),
          n(r.amount),
          r.name,
          phone(r.phone),
          r.ref,
          r.account_no,
          r.customer,
          r.rule,
          r.confidence,
          r.by,
          r.reason,
          r.alloc ?? '',
        ]);
      return { filename: `matched-${slug}.csv`, text: toCsv(out), rows: rows.length };
    }
    if (kind === 'exceptions') {
      const rows = this.db.all<{
        receipt: string;
        at: number;
        amount: number;
        phone: string;
        name: string;
        ref: string;
        state: string;
        note: string;
        account_no: string | null;
        confidence: string | null;
      }>(
        `SELECT r.receipt, r.completed_at AS at, r.amount_cents AS amount, r.payer_phone AS phone, r.payer_name AS name, r.account_raw AS ref, r.state, r.note,
                (SELECT a.account_no FROM suggestions g JOIN accounts a ON a.id = g.account_id WHERE g.row_id = r.id AND g.rank = 0) AS account_no,
                (SELECT g.confidence FROM suggestions g WHERE g.row_id = r.id AND g.rank = 0) AS confidence
         FROM statement_rows r WHERE r.period_id = ? AND r.state IN ('new','unmatched','suggested','parked') ORDER BY ABS(r.amount_cents) DESC, r.id`,
        [periodId],
      );
      const out: Cell[][] = [
        [
          'Receipt',
          'Completed (Nairobi)',
          'Amount KES',
          'Payer name',
          'Payer phone',
          'Reference typed',
          'State',
          'Why it needs a person',
          'Best suggestion',
          'Suggestion confidence',
        ],
      ];
      for (const r of rows)
        out.push([
          r.receipt,
          formatNairobi(r.at),
          n(r.amount),
          r.name,
          phone(r.phone),
          r.ref,
          r.state,
          r.note,
          r.account_no ?? '',
          r.confidence ?? '',
        ]);
      return { filename: `exceptions-${slug}.csv`, text: toCsv(out), rows: rows.length };
    }
    if (kind === 'decisions') {
      const rows = this.db.all<{
        at: number;
        receipt: string;
        action: string;
        account_no: string | null;
        who: string;
        why: string;
      }>(
        'SELECT d.at, r.receipt, d.action, a.account_no, d.who, d.why FROM decisions d JOIN statement_rows r ON r.id = d.row_id LEFT JOIN accounts a ON a.id = d.account_id WHERE r.period_id = ? ORDER BY d.id',
        [periodId],
      );
      const out: Cell[][] = [['Time (Nairobi)', 'Receipt', 'Action', 'Account', 'Who', 'Why']];
      for (const r of rows)
        out.push([formatNairobi(r.at), r.receipt, r.action, r.account_no ?? '', r.who, r.why]);
      return { filename: `decisions-${slug}.csv`, text: toCsv(out), rows: rows.length };
    }
    if (kind === 'rejected') {
      const rows = this.db.all<{ filename: string; rejected_json: string | null }>(
        "SELECT filename, rejected_json FROM imports WHERE period_id = ? AND kind = 'statement' ORDER BY id",
        [periodId],
      );
      const out: Cell[][] = [['File', 'Line', 'Problem', 'Row as read']];
      let count = 0;
      for (const f of rows) {
        for (const i of JSON.parse(f.rejected_json ?? '[]') as {
          lineNo: number;
          message: string;
          raw: string[];
        }[]) {
          out.push([f.filename, { n: String(i.lineNo) }, i.message, i.raw.join(' | ')]);
          count++;
        }
      }
      return { filename: `set-aside-rows-${slug}.csv`, text: toCsv(out), rows: count };
    }
    const rec = buildReconciliation(this.reconRows(periodId));
    const b = rec.buckets;
    const line = (label: string, count: number, cents: number): Cell[] => [
      label,
      { n: String(count) },
      n(cents),
    ];
    const out: Cell[][] = [
      ['Period', period.label, `${period.startDay} to ${period.endDay}`],
      ['Status', period.status, period.closeChecksum ?? ''],
      [],
      ['Line', 'Rows', 'KES'],
      line('Matched on their own', rec.counts.matchedAuto, b.matchedAuto),
      line('Matched after review', rec.counts.matchedReviewed, b.matchedReviewed),
      line('Parked', rec.counts.parked, b.parked),
      line('Awaiting a decision', rec.counts.awaiting, b.awaiting),
      line('Excluded', rec.counts.excluded, b.excluded),
      line('Statement total', rec.rowCount, rec.totalCents),
      line(
        'Unexplained (parked plus awaiting)',
        rec.counts.parked + rec.counts.awaiting,
        rec.unexplainedCents,
      ),
    ];
    return { filename: `month-end-${slug}.csv`, text: toCsv(out), rows: rec.rowCount };
  }

  // ---- closing and reopening -----------------------------------------------------------------

  async closePeriod(req: CloseRequest): Promise<PeriodInfo> {
    const periodId = this.currentPeriodId();
    if (periodId === null) throw new AppError('no_period', 'Load a statement first.');
    const period = this.periodRow(periodId) as PeriodInfo;
    if (period.status === 'closed')
      throw new AppError('period_closed', 'This period is already closed.');
    const view = await this.reconciliation();
    if (
      view.controlDifferenceCents !== null &&
      view.controlDifferenceCents !== 0 &&
      req.controlNote.trim().length < 5
    ) {
      throw new AppError(
        'control_total',
        'The statement total differs from the total you entered. Say why that is acceptable before closing.',
      );
    }
    const checksum = await sha256(
      JSON.stringify({
        files: view.imports.map((i) => i.checksum).sort(),
        total: view.totalCents,
        buckets: view.buckets,
      }),
    );
    const who = this.operator();
    const summary = JSON.stringify({
      total: view.totalCents,
      buckets: view.buckets,
      unexplained: view.unexplainedCents,
      note: req.note.trim().slice(0, 300),
      controlNote: req.controlNote.trim().slice(0, 300),
    });
    this.db.tx(() => {
      this.db.run(
        "UPDATE periods SET status = 'closed', closed_at = ?, closed_by = ?, close_checksum = ?, close_total_cents = ?, close_summary = ? WHERE id = ?",
        [this.now(), who, checksum, view.totalCents, summary, periodId],
      );
      this.audit(
        who,
        'period_closed',
        `${period.label} total=${view.totalCents} unexplained=${view.unexplainedCents} checksum=${checksum.slice(0, 16)}`,
      );
    });
    this.touch();
    return this.periodRow(periodId) as PeriodInfo;
  }

  reopenPeriod(reason: string): PeriodInfo {
    const periodId = this.currentPeriodId();
    if (periodId === null) throw new AppError('no_period', 'Load a statement first.');
    const period = this.periodRow(periodId) as PeriodInfo;
    if (period.status !== 'closed') throw new AppError('invalid', 'This period is already open.');
    const why = reason.trim();
    if (why.length < 5)
      throw new AppError(
        'invalid',
        'Give a reason of at least five characters. It is recorded in the audit log.',
      );
    const who = this.operator();
    this.db.tx(() => {
      this.db.run("UPDATE periods SET status = 'open' WHERE id = ?", [periodId]);
      this.audit(
        who,
        'period_reopened',
        `${period.label} was closed with checksum ${period.closeChecksum ?? ''}. Reason: ${why.slice(0, 300)}`,
      );
    });
    this.touch();
    return this.periodRow(periodId) as PeriodInfo;
  }

  auditLog(limit = 50): { at: number; who: string; event: string; detail: string }[] {
    return this.db.all<{ at: number; who: string; event: string; detail: string }>(
      'SELECT at, who, event, detail FROM audit_log ORDER BY id DESC LIMIT ?',
      [Math.min(Math.max(limit, 1), 500)],
    );
  }

  /** For tests and the integrity page: raw database access is not exposed beyond this. */
  rawForTests(): Db {
    return this.db;
  }
}

function suggestPeriod(
  first: string | null,
  last: string | null,
): { label: string; startDay: string; endDay: string } {
  if (!first || !last) return { label: '', startDay: '', endDay: '' };
  const [y1, m1] = first.split('-').map(Number) as [number, number];
  const [y2, m2] = last.split('-').map(Number) as [number, number];
  const start = `${String(y1).padStart(4, '0')}-${String(m1).padStart(2, '0')}-01`;
  const lastDay = new Date(Date.UTC(y2, m2, 0)).getUTCDate();
  const end = `${String(y2).padStart(4, '0')}-${String(m2).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  const name = new Intl.DateTimeFormat('en-KE', {
    timeZone: 'UTC',
    month: 'long',
    year: 'numeric',
  });
  const label =
    y1 === y2 && m1 === m2
      ? name.format(new Date(Date.UTC(y1, m1 - 1, 1)))
      : `${name.format(new Date(Date.UTC(y1, m1 - 1, 1)))} to ${name.format(new Date(Date.UTC(y2, m2 - 1, 1)))}`;
  return { label, startDay: start, endDay: end };
}
