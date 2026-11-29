export type Confidence = 'exact' | 'strong' | 'plausible' | 'weak';

export type RuleId = 'exact' | 'normalised' | 'amount_date' | 'phone' | 'name' | 'fuzzy';

export type RowState = 'new' | 'unmatched' | 'suggested' | 'matched' | 'parked' | 'excluded';

export type ExcludeReason =
  | 'failed'
  | 'zero'
  | 'money_out'
  | 'duplicate'
  | 'reversed'
  | 'reversal'
  | 'not_ours';

export type ParkReason = 'unknown_status' | 'reversal_unlinked' | 'reversal_original_closed' | 'parked_by_person';

export type DecisionAction =
  | 'auto_accept'
  | 'accept'
  | 'choose_account'
  | 'split'
  | 'park'
  | 'not_ours'
  | 'unmatch'
  | 'reverse';

/** A row as it enters matching. */
export interface PaymentInput {
  id: number;
  amountCents: number;
  completedAt: number;
  account: string;
  name: string;
  phone: string;
}

export interface AccountRec {
  id: number;
  accountNo: string;
  customerName: string;
}

export interface InvoiceRec {
  id: number;
  accountId: number;
  number: string;
  outstandingCents: number;
  /** YYYY-MM-DD */
  dueDate: string;
}

export interface KnownPhone {
  phoneKey: string;
  accountId: number;
}

export interface Evidence {
  rule: RuleId;
  confidence: Confidence;
  text: string;
}

export interface Candidate {
  accountId: number;
  confidence: Confidence;
  evidence: Evidence[];
}

export interface MatchSettings {
  /** Rules the user may switch on to accept on their own. Exact and normalised are always on. */
  autoAccept: { amount_date: boolean; phone: boolean };
  /** A prefix customers leave out, such as "BB" when the account is BB10432. */
  implicitPrefix: string;
  extraPrefixes: string[];
  dateWindowDays: number;
}

export const DEFAULT_SETTINGS: MatchSettings = {
  autoAccept: { amount_date: false, phone: false },
  implicitPrefix: '',
  extraPrefixes: [],
  dateWindowDays: 45,
};

export interface Split {
  /** null means a credit held on the account. */
  invoiceId: number | null;
  cents: number;
  reason: string;
}

export interface MatchOutcome {
  state: 'matched' | 'suggested' | 'unmatched';
  /** Set when the row was accepted without a person. */
  accepted?: { accountId: number; rule: RuleId; confidence: Confidence; reason: string };
  candidates: Candidate[];
  /** Plain reason shown for rows that are not matched. */
  note: string;
  exceptionKind?: 'unknown_account' | 'no_account_text' | 'ambiguous' | 'doubtful';
}
