/** Shapes that cross the boundary between the page and the worker. Plain data only. */
import type { DateFormat, Zone } from '../domain/dates';
import type { OwedField, StatementField } from '../domain/mapping';
import type { AgeingRow, Buckets, Counts } from '../domain/reconcile';
import type {
  Confidence,
  Evidence,
  ExcludeReason,
  MatchSettings,
  RowState,
  RuleId,
} from '../domain/types';

export interface FileInput {
  name: string;
  bytes: Uint8Array;
}

export interface PeriodInfo {
  id: number;
  label: string;
  startDay: string;
  endDay: string;
  status: 'open' | 'closed';
  closedAt: number | null;
  closedBy: string | null;
  closeChecksum: string | null;
  rowCount: number;
}

export interface AppState {
  operator: string;
  periods: PeriodInfo[];
  currentPeriodId: number | null;
  counts: {
    accounts: number;
    invoices: number;
    statements: number;
    rows: number;
    awaiting: number;
    unmatched: number;
  };
  /** True once matching has been run for the current period. */
  matched: boolean;
  settings: MatchSettings;
  storage: { persisted: boolean; message: string };
}

export interface MappingSuggestion<F extends string> {
  columns: Partial<Record<F, number>>;
  dateFormat: DateFormat;
  zone: Zone;
  /** True when the mapping came from one saved for a file with these headers. */
  fromSaved: boolean;
}

export interface FileInspection<F extends string> {
  name: string;
  checksum: string;
  byteCount: number;
  delimiter: string;
  headers: string[];
  /** The first few data rows, as text. */
  sample: string[][];
  rowCount: number;
  suggestion: MappingSuggestion<F>;
  fieldsTruncated: number;
  /** Set when this exact file was imported before. */
  alreadyImported: { when: number; period: string | null } | null;
}

export type StatementInspection = FileInspection<StatementField>;
export type OwedInspection = FileInspection<OwedField>;

export interface MappingInput<F extends string> {
  columns: Partial<Record<F, number>>;
  dateFormat: DateFormat;
  zone: Zone;
}

export interface IssueInfo {
  lineNo: number;
  message: string;
  raw: string[];
}

export interface StatementPreview {
  problems: { field: string; message: string }[];
  rows: number;
  issues: IssueInfo[];
  issueCount: number;
  dateFormat: string;
  dateAmbiguous: boolean;
  dateConflict: boolean;
  totalCents: number;
  kinds: Record<string, number>;
  firstDay: string | null;
  lastDay: string | null;
  duplicates: number;
  /** Rows in the file whose date falls outside the chosen period. */
  outsidePeriod: number;
  /** Total of the rows minus the control total typed by the user, when one was typed. */
  controlDifferenceCents: number | null;
  suggestedPeriod: { label: string; startDay: string; endDay: string };
}

export interface ImportRequest {
  file: FileInput;
  mapping: MappingInput<StatementField>;
  /** An existing open period, or a new one. */
  periodId: number | null;
  newPeriod?: { label: string; startDay: string; endDay: string };
  controlTotalCents: number | null;
  /** The user agreed to set aside the rows that could not be read. */
  acceptRejected: boolean;
  /** Why a total that does not match the control total is being accepted. */
  controlNote: string;
}

export interface StatementImportResult {
  importId: number;
  periodId: number;
  rows: number;
  payments: number;
  duplicates: number;
  excluded: number;
  parked: number;
  rejected: number;
  totalCents: number;
  checksum: string;
  outsidePeriod: number;
}

export interface OwedPreview {
  problems: { field: string; message: string }[];
  rows: number;
  accounts: number;
  issues: IssueInfo[];
  issueCount: number;
  totalCents: number;
  collidingKeys: string[][];
  newAccounts: number;
  newInvoices: number;
  existingInvoices: number;
}

export interface OwedImportRequest {
  file: FileInput;
  mapping: MappingInput<OwedField>;
  acceptRejected: boolean;
}

export interface OwedImportResult {
  accounts: number;
  invoices: number;
  skippedExisting: number;
  rejected: number;
  totalCents: number;
}

export interface MatchRunResult {
  processed: number;
  matched: number;
  suggested: number;
  unmatched: number;
  byRule: Partial<Record<RuleId, number>>;
  /** Rows whose best suggestion came from each rule (not accepted). */
  suggestedByRule: Partial<Record<RuleId, number>>;
}

export interface MatchSummary {
  acceptedByRule: { rule: string; rows: number }[];
  suggestedByRule: { rule: string; rows: number }[];
  unmatched: number;
  parked: number;
  excluded: number;
  reviewed: number;
  payments: number;
}

export type View = 'review' | 'suggested' | 'unmatched' | 'parked' | 'matched' | 'excluded' | 'all';

export interface RowQuery {
  view: View;
  search: string;
  page: number;
  pageSize: number;
  /** Show only rows whose best suggestion has this confidence. */
  confidence?: Confidence | null;
  excludeReason?: ExcludeReason | null;
}

export interface RowItem {
  id: number;
  receipt: string;
  completedAt: number;
  amountCents: number;
  account: string;
  name: string;
  phone: string;
  state: RowState;
  excludeReason: ExcludeReason | null;
  note: string;
  topAccountNo: string | null;
  topCustomer: string | null;
  topConfidence: Confidence | null;
  topRule: RuleId | null;
  matchedAccountNo: string | null;
  matchedCustomer: string | null;
  decidedBy: string | null;
}

export interface RowPage {
  items: RowItem[];
  total: number;
  page: number;
  pageSize: number;
  /** Row ids for the whole filtered set, in order, so keyboard "next" works across pages. */
  ids: number[];
}

export interface ViewCounts {
  review: number;
  suggested: number;
  unmatched: number;
  parked: number;
  matched: number;
  excluded: number;
  all: number;
}

export interface InvoiceInfo {
  id: number;
  number: string;
  dueDay: string;
  amountCents: number;
  outstandingCents: number;
}

export interface CandidateInfo {
  accountId: number;
  accountNo: string;
  customer: string;
  confidence: Confidence;
  evidence: Evidence[];
  invoices: InvoiceInfo[];
  creditCents: number;
  /** What accepting would do, as lines. */
  plan: { invoiceId: number | null; number: string | null; cents: number; reason: string }[];
}

export interface DecisionInfo {
  id: number;
  action: string;
  accountNo: string | null;
  who: string;
  why: string;
  at: number;
}

export interface RowDetail {
  item: RowItem;
  details: string;
  statusRaw: string;
  line: number;
  candidates: CandidateInfo[];
  match: {
    accountId: number;
    accountNo: string;
    customer: string;
    rule: string;
    confidence: Confidence;
    reason: string;
    decidedBy: string;
    splits: { invoiceId: number | null; number: string | null; cents: number; reason: string }[];
  } | null;
  history: DecisionInfo[];
  periodClosed: boolean;
  linkedReceipt: string | null;
}

export type DecideCommand =
  | { kind: 'accept'; rowId: number; accountId: number; why: string }
  | { kind: 'choose_account'; rowId: number; accountId: number; why: string }
  | {
      kind: 'split';
      rowId: number;
      accountId: number;
      splits: { invoiceId: number | null; cents: number }[];
      why: string;
    }
  | { kind: 'park'; rowId: number; why: string }
  | { kind: 'not_ours'; rowId: number; why: string }
  | { kind: 'unmatch'; rowId: number; why: string };

export interface BulkResult {
  accepted: number;
  skipped: number;
  skippedReason: string;
}

export interface AccountOption {
  id: number;
  accountNo: string;
  customer: string;
}

export interface ReconciliationView {
  period: PeriodInfo;
  totalCents: number;
  rowCount: number;
  buckets: Buckets;
  counts: Counts;
  unexplainedCents: number;
  /** Money in only (positive rows), for the "received" figure. */
  receivedCents: number;
  duplicateCents: number;
  controlDifferenceCents: number | null;
  ageing: AgeingRow[];
  ageingAsOf: string;
  credits: { accountNo: string; customer: string; cents: number }[];
  /** Matched money by rule. */
  byRule: { rule: string; rows: number; cents: number }[];
  imports: {
    filename: string;
    checksum: string;
    rowCount: number;
    totalCents: number;
    createdAt: number;
  }[];
  integrityProblems: string[];
  changes: ChangesView | null;
}

export interface ChangesView {
  previousLabel: string;
  items: { label: string; previousCents: number; currentCents: number }[];
  rowsPrevious: number;
  rowsCurrent: number;
}

export interface CustomerLine {
  id: number;
  accountNo: string;
  customer: string;
  outstandingCents: number;
  creditCents: number;
  paidCents: number;
}

export interface CustomerStatement {
  accountNo: string;
  customer: string;
  invoices: (InvoiceInfo & {
    paidCents: number;
    splits: { receipt: string; at: number; cents: number }[];
  })[];
  creditCents: number;
  outstandingCents: number;
  payments: {
    rowId: number;
    receipt: string;
    at: number;
    amountCents: number;
    rule: string;
    decidedBy: string;
  }[];
}

export type ExportKind = 'matched' | 'exceptions' | 'summary' | 'decisions' | 'rejected';

export interface ExportFile {
  filename: string;
  text: string;
  rows: number;
}

export interface CloseRequest {
  note: string;
  /** Why a difference from the control total is accepted. */
  controlNote: string;
}

export interface SettingsPatch {
  autoAmountDate?: boolean;
  autoPhone?: boolean;
  implicitPrefix?: string;
  extraPrefixes?: string[];
  dateWindowDays?: number;
}
