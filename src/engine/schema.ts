/**
 * The database. The constraints and triggers here are the first line of defence for the invariants in
 * docs/PRODUCT.md: one match per payment, append-only decisions and audit log, frozen closed periods.
 */
export const SCHEMA_VERSION = 1;

export const SCHEMA_SQL = `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE periods (
  id INTEGER PRIMARY KEY,
  label TEXT NOT NULL UNIQUE,
  start_day TEXT NOT NULL,
  end_day TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closed_at INTEGER,
  closed_by TEXT,
  close_checksum TEXT,
  close_total_cents INTEGER,
  close_summary TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE imports (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('statement', 'owed')),
  period_id INTEGER REFERENCES periods(id),
  filename TEXT NOT NULL,
  checksum TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  row_count INTEGER NOT NULL,
  rejected_count INTEGER NOT NULL DEFAULT 0,
  rejected_json TEXT,
  total_cents INTEGER NOT NULL,
  control_total_cents INTEGER,
  control_note TEXT,
  mapping_json TEXT,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX imports_once ON imports (kind, COALESCE(period_id, 0), checksum);

CREATE TABLE customers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE accounts (
  id INTEGER PRIMARY KEY,
  account_no TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  created_at INTEGER NOT NULL
);

CREATE TABLE invoices (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  number TEXT NOT NULL UNIQUE COLLATE NOCASE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  due_day TEXT NOT NULL,
  import_id INTEGER REFERENCES imports(id)
);
CREATE INDEX invoices_account ON invoices (account_id);

CREATE TABLE statement_rows (
  id INTEGER PRIMARY KEY,
  import_id INTEGER NOT NULL REFERENCES imports(id),
  period_id INTEGER NOT NULL REFERENCES periods(id),
  line_no INTEGER NOT NULL,
  receipt TEXT NOT NULL,
  receipt_key TEXT NOT NULL,
  completed_at INTEGER NOT NULL,
  details TEXT NOT NULL,
  status_raw TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  account_raw TEXT NOT NULL,
  payer_name TEXT NOT NULL,
  payer_phone TEXT NOT NULL,
  phone_key TEXT,
  state TEXT NOT NULL CHECK (state IN ('new', 'unmatched', 'suggested', 'matched', 'parked', 'excluded')),
  exclude_reason TEXT CHECK (exclude_reason IN ('failed', 'zero', 'money_out', 'duplicate', 'reversed', 'reversal', 'not_ours')),
  park_reason TEXT,
  note TEXT NOT NULL DEFAULT '',
  link_row_id INTEGER REFERENCES statement_rows(id),
  locked INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  CHECK ((state = 'excluded') = (exclude_reason IS NOT NULL))
);
CREATE INDEX rows_period_state ON statement_rows (period_id, state);
CREATE INDEX rows_receipt ON statement_rows (receipt_key);

CREATE TABLE suggestions (
  row_id INTEGER NOT NULL REFERENCES statement_rows(id),
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  rank INTEGER NOT NULL,
  confidence TEXT NOT NULL CHECK (confidence IN ('exact', 'strong', 'plausible', 'weak')),
  evidence_json TEXT NOT NULL,
  PRIMARY KEY (row_id, account_id)
);

CREATE TABLE decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  row_id INTEGER NOT NULL REFERENCES statement_rows(id),
  action TEXT NOT NULL CHECK (action IN ('auto_accept', 'accept', 'choose_account', 'split', 'park', 'not_ours', 'unmatch', 'reverse')),
  account_id INTEGER REFERENCES accounts(id),
  payload_json TEXT,
  who TEXT NOT NULL,
  why TEXT NOT NULL CHECK (length(why) > 0),
  at INTEGER NOT NULL
);

CREATE TABLE matches (
  id INTEGER PRIMARY KEY,
  row_id INTEGER NOT NULL UNIQUE REFERENCES statement_rows(id),
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  rule TEXT NOT NULL,
  confidence TEXT NOT NULL CHECK (confidence IN ('exact', 'strong', 'plausible', 'weak')),
  reason TEXT NOT NULL,
  decided_by TEXT NOT NULL,
  decision_id INTEGER NOT NULL REFERENCES decisions(id),
  created_at INTEGER NOT NULL
);

CREATE TABLE splits (
  id INTEGER PRIMARY KEY,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  invoice_id INTEGER REFERENCES invoices(id),
  cents INTEGER NOT NULL CHECK (cents > 0),
  reason TEXT NOT NULL
);
CREATE UNIQUE INDEX splits_once ON splits (match_id, COALESCE(invoice_id, 0));
CREATE INDEX splits_invoice ON splits (invoice_id);

CREATE VIEW credits AS
  SELECT s.id, m.account_id, m.row_id, s.cents FROM splits s JOIN matches m ON m.id = s.match_id WHERE s.invoice_id IS NULL;

CREATE TABLE exceptions (
  row_id INTEGER PRIMARY KEY REFERENCES statement_rows(id),
  kind TEXT NOT NULL,
  detail TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE mappings (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('statement', 'owed')),
  signature TEXT NOT NULL,
  mapping_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (kind, signature)
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  who TEXT NOT NULL,
  event TEXT NOT NULL,
  detail TEXT NOT NULL
);

-- Append-only: a decision or audit entry can never be changed or removed. Undo is a new decision.
CREATE TRIGGER decisions_no_update BEFORE UPDATE ON decisions BEGIN SELECT RAISE(ABORT, 'append_only'); END;
CREATE TRIGGER decisions_no_delete BEFORE DELETE ON decisions BEGIN SELECT RAISE(ABORT, 'append_only'); END;
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'append_only'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'append_only'); END;

-- A closed period is frozen: rows, matches, splits and decisions inside it cannot change.
CREATE TRIGGER rows_frozen_insert BEFORE INSERT ON statement_rows
  WHEN (SELECT status FROM periods WHERE id = NEW.period_id) = 'closed'
  BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER rows_frozen_update BEFORE UPDATE ON statement_rows
  WHEN (SELECT status FROM periods WHERE id = OLD.period_id) = 'closed'
  BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER rows_frozen_delete BEFORE DELETE ON statement_rows
  WHEN (SELECT status FROM periods WHERE id = OLD.period_id) = 'closed'
  BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER matches_frozen_insert BEFORE INSERT ON matches
  WHEN (SELECT p.status FROM statement_rows r JOIN periods p ON p.id = r.period_id WHERE r.id = NEW.row_id) = 'closed'
  BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER matches_frozen_update BEFORE UPDATE ON matches
  WHEN (SELECT p.status FROM statement_rows r JOIN periods p ON p.id = r.period_id WHERE r.id = OLD.row_id) = 'closed'
  BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER matches_frozen_delete BEFORE DELETE ON matches
  WHEN (SELECT p.status FROM statement_rows r JOIN periods p ON p.id = r.period_id WHERE r.id = OLD.row_id) = 'closed'
  BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER splits_frozen_insert BEFORE INSERT ON splits
  WHEN (SELECT p.status FROM matches m JOIN statement_rows r ON r.id = m.row_id JOIN periods p ON p.id = r.period_id WHERE m.id = NEW.match_id) = 'closed'
  BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER splits_frozen_delete BEFORE DELETE ON splits
  WHEN (SELECT p.status FROM matches m JOIN statement_rows r ON r.id = m.row_id JOIN periods p ON p.id = r.period_id WHERE m.id = OLD.match_id) = 'closed'
  BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER decisions_frozen_insert BEFORE INSERT ON decisions
  WHEN (SELECT p.status FROM statement_rows r JOIN periods p ON p.id = r.period_id WHERE r.id = NEW.row_id) = 'closed'
  BEGIN SELECT RAISE(ABORT, 'period_closed'); END;

-- A payment can only be matched while it is open, and only if it is money in.
CREATE TRIGGER matches_open_row BEFORE INSERT ON matches
  WHEN (SELECT state FROM statement_rows WHERE id = NEW.row_id) NOT IN ('new', 'unmatched', 'suggested')
    OR (SELECT amount_cents FROM statement_rows WHERE id = NEW.row_id) <= 0
  BEGIN SELECT RAISE(ABORT, 'row_not_open'); END;
`;
