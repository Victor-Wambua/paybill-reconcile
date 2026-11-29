import { DAY_MS, dayToMs } from './dates';
import { formatKes } from './money';
import { FuzzyIndex } from './fuzzy';
import { canonicalKey, clip, nameKey, phoneKey } from './normalize';
import type {
  AccountRec,
  Candidate,
  Confidence,
  Evidence,
  InvoiceRec,
  KnownPhone,
  MatchOutcome,
  MatchSettings,
  PaymentInput,
  RuleId,
} from './types';

export interface RuleDescriptor {
  id: RuleId;
  name: string;
  /** Plain-language explanation shown on the Help page, so the page cannot drift from the code. */
  explain: string;
  /** May this rule accept a payment without a person looking at it? */
  canAutoAccept: boolean;
  /** Is it on from the start? */
  autoAcceptDefault: boolean;
  /** May the user switch auto-accept on? */
  userCanEnable: boolean;
}

/** The order here is the order the rules run in. */
export const RULES: readonly RuleDescriptor[] = [
  {
    id: 'exact',
    name: 'Exact account number',
    explain:
      'The reference the payer typed is character for character the account number. It accepts on its own, because nothing was guessed.',
    canAutoAccept: true,
    autoAcceptDefault: true,
    userCanEnable: false,
  },
  {
    id: 'normalised',
    name: 'Account number after tidying',
    explain:
      'Ignoring capital letters, spaces, dashes and other punctuation, and words such as ACC or A/C in front, the reference is the account number. It accepts on its own only when exactly one account fits.',
    canAutoAccept: true,
    autoAcceptDefault: true,
    userCanEnable: false,
  },
  {
    id: 'amount_date',
    name: 'Amount and date fit one invoice',
    explain:
      'The payment equals the balance of one open invoice, and its date is close to that invoice’s due date. A suggestion unless you switch it on. When more than three accounts have an open invoice for that amount, the rule says nothing, because that would be noise.',
    canAutoAccept: true,
    autoAcceptDefault: false,
    userCanEnable: true,
  },
  {
    id: 'phone',
    name: 'Known payer phone',
    explain:
      'The same phone number paid an account before and was matched to it. A suggestion unless you switch it on.',
    canAutoAccept: true,
    autoAcceptDefault: false,
    userCanEnable: true,
  },
  {
    id: 'name',
    name: 'Customer name typed as the reference',
    explain:
      'The payer typed a name instead of a number, and the words are the same as one customer’s name. Always a suggestion.',
    canAutoAccept: false,
    autoAcceptDefault: false,
    userCanEnable: false,
  },
  {
    id: 'fuzzy',
    name: 'Account number one character away',
    explain:
      'The reference is one typing slip away from an account number: a wrong, missing, extra or swapped character. Always a suggestion; it is never accepted on its own.',
    canAutoAccept: false,
    autoAcceptDefault: false,
    userCanEnable: false,
  },
];

export const RULE_BY_ID: Readonly<Record<RuleId, RuleDescriptor>> = Object.fromEntries(
  RULES.map((r) => [r.id, r]),
) as Record<RuleId, RuleDescriptor>;

export function ruleAutoAccepts(id: RuleId, settings: MatchSettings): boolean {
  const rule = RULE_BY_ID[id];
  if (!rule.canAutoAccept) return false;
  if (id === 'amount_date') return settings.autoAccept.amount_date;
  if (id === 'phone') return settings.autoAccept.phone;
  return true;
}

/** More accounts than this sharing one amount, one phone or one name is noise, not evidence: the rule stays silent. */
export const MAX_RULE_CANDIDATES = 3;
/** The most suggestions kept for one payment. */
export const MAX_SUGGESTIONS = 6;

export interface MatchIndex {
  settings: MatchSettings;
  accounts: Map<number, AccountRec>;
  exact: Map<string, number[]>;
  byKey: Map<string, number[]>;
  keyOf: Map<number, string>;
  byAmount: Map<number, InvoiceRec[]>;
  byPhone: Map<string, Set<number>>;
  byName: Map<string, number[]>;
  fuzzy: FuzzyIndex;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

export function buildIndex(
  accounts: readonly AccountRec[],
  openInvoices: readonly InvoiceRec[],
  knownPhones: readonly KnownPhone[],
  settings: MatchSettings,
): MatchIndex {
  const idx: MatchIndex = {
    settings,
    accounts: new Map(),
    exact: new Map(),
    byKey: new Map(),
    keyOf: new Map(),
    byAmount: new Map(),
    byPhone: new Map(),
    byName: new Map(),
    fuzzy: new FuzzyIndex(),
  };
  for (const a of accounts) {
    idx.accounts.set(a.id, a);
    push(idx.exact, a.accountNo, a.id);
    const key = canonicalKey(a.accountNo, settings.extraPrefixes);
    idx.keyOf.set(a.id, key);
    push(idx.byKey, key, a.id);
    const nk = nameKey(a.customerName);
    if (nk !== '') push(idx.byName, nk, a.id);
  }
  // Fuzzy search runs over distinct keys; a key shared by two accounts is already ambiguous under rule 2.
  for (const [key, ids] of idx.byKey)
    if (ids.length === 1 && ids[0] !== undefined) idx.fuzzy.add(ids[0], key);
  for (const inv of openInvoices)
    if (inv.outstandingCents > 0) push(idx.byAmount, inv.outstandingCents, inv);
  for (const kp of knownPhones) {
    const set = idx.byPhone.get(kp.phoneKey);
    if (set) set.add(kp.accountId);
    else idx.byPhone.set(kp.phoneKey, new Set([kp.accountId]));
  }
  return idx;
}

type RuleFn = (row: PaymentInput, idx: MatchIndex) => Candidate[];

function one(accountId: number, rule: RuleId, confidence: Confidence, text: string): Candidate {
  const evidence: Evidence = { rule, confidence, text };
  return { accountId, confidence, evidence: [evidence] };
}

const q = (s: string) => `“${clip(s)}”`;

export const exactRule: RuleFn = (row, idx) => {
  const ids = idx.exact.get(row.account);
  if (!ids) return [];
  return ids.map((id) =>
    one(
      id,
      'exact',
      'exact',
      `${q(row.account)} is exactly the account number ${q(idx.accounts.get(id)?.accountNo ?? '')}.`,
    ),
  );
};

/** Keys a payer's text may stand for: itself, and with the business prefix added when they typed only digits. */
export function rowKeys(raw: string, settings: MatchSettings): string[] {
  const key = canonicalKey(raw, settings.extraPrefixes);
  if (key === '') return [];
  const keys = [key];
  const prefix = canonicalKey(settings.implicitPrefix);
  if (prefix !== '' && /^\d+$/.test(key)) keys.push(prefix + key);
  return keys;
}

export const normalisedRule: RuleFn = (row, idx) => {
  const ids = new Set<number>();
  let usedKey = '';
  for (const key of rowKeys(row.account, idx.settings)) {
    for (const id of idx.byKey.get(key) ?? []) {
      ids.add(id);
      usedKey ||= key;
    }
  }
  if (ids.size === 0) return [];
  // Exact matches are rule 1's business; if the text is already exact, this rule adds nothing.
  if (idx.exact.has(row.account)) return [];
  const ambiguous = ids.size > 1;
  return [...ids]
    .sort((a, b) => a - b)
    .map((id) => {
      const no = idx.accounts.get(id)?.accountNo ?? '';
      const base = `${q(row.account)} and ${q(no)} both become ${usedKey} once case, spaces, punctuation and words like ACC are removed.`;
      return one(
        id,
        'normalised',
        ambiguous ? 'weak' : 'strong',
        ambiguous
          ? `${base} ${ids.size} accounts share that form, so it cannot be decided automatically.`
          : base,
      );
    });
};

function dueDistanceDays(row: PaymentInput, inv: InvoiceRec): number {
  return Math.round(Math.abs(row.completedAt - dayToMs(inv.dueDate)) / DAY_MS);
}

export const amountDateRule: RuleFn = (row, idx) => {
  const window = idx.settings.dateWindowDays;
  const fits = (idx.byAmount.get(row.amountCents) ?? []).filter(
    (inv) => dueDistanceDays(row, inv) <= window,
  );
  if (fits.length === 0) return [];
  const perAccount = new Map<number, InvoiceRec[]>();
  for (const inv of fits) {
    const list = perAccount.get(inv.accountId);
    if (list) list.push(inv);
    else perAccount.set(inv.accountId, [inv]);
  }
  if (perAccount.size > MAX_RULE_CANDIDATES) return [];
  const unique = perAccount.size === 1;
  return [...perAccount.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([accountId, list]) => {
      const first = list[0] as InvoiceRec;
      const days = dueDistanceDays(row, first);
      const numbers =
        list.length === 1
          ? `invoice ${first.number}`
          : `invoices ${list.map((i) => i.number).join(' and ')}`;
      const text = unique
        ? `${formatKes(row.amountCents)} equals the open balance of ${numbers}, due ${days} day${days === 1 ? '' : 's'} from the payment date. No other account has an open invoice for that amount within ${window} days.`
        : `${formatKes(row.amountCents)} equals the open balance of ${numbers}, but ${perAccount.size} accounts have an open invoice for that amount within ${window} days.`;
      return one(accountId, 'amount_date', unique ? 'plausible' : 'weak', text);
    });
};

export const phoneRule: RuleFn = (row, idx) => {
  const pk = phoneKey(row.phone);
  if (!pk) return [];
  const ids = idx.byPhone.get(pk.key);
  if (!ids || ids.size === 0 || ids.size > MAX_RULE_CANDIDATES) return [];
  const unique = ids.size === 1;
  return [...ids]
    .sort((a, b) => a - b)
    .map((id) => {
      const text = pk.masked
        ? `The same masked phone pattern paid account ${q(idx.accounts.get(id)?.accountNo ?? '')} before. Masked numbers can belong to different people.`
        : `This phone number paid account ${q(idx.accounts.get(id)?.accountNo ?? '')} before and that match was accepted.${unique ? '' : ` ${ids.size} accounts have been paid from it.`}`;
      return one(id, 'phone', unique && !pk.masked ? 'plausible' : 'weak', text);
    });
};

export const nameRule: RuleFn = (row, idx) => {
  const key = nameKey(row.account);
  if (key === '' || key.split(' ').length < 2) return [];
  const ids = idx.byName.get(key);
  if (!ids || ids.length > MAX_RULE_CANDIDATES) return [];
  return ids.map((id) =>
    one(
      id,
      'name',
      ids.length === 1 ? 'plausible' : 'weak',
      `The reference ${q(row.account)} has the same words as the customer name ${q(idx.accounts.get(id)?.customerName ?? '')}.${ids.length === 1 ? '' : ` ${ids.length} customers share those words.`}`,
    ),
  );
};

/** The edit that turns what the payer typed into the real account key, said from the payer's side. */
const EDIT_WORDS = {
  substitution: 'one character is different',
  deletion: 'one extra character was typed',
  insertion: 'one character is missing',
  swap: 'two neighbouring characters are swapped',
} as const;

export const fuzzyRule: RuleFn = (row, idx) => {
  const hits = new Map<number, Candidate>();
  for (const key of rowKeys(row.account, idx.settings)) {
    for (const hit of idx.fuzzy.find(key)) {
      if (hits.has(hit.id)) continue;
      hits.set(
        hit.id,
        one(
          hit.id,
          'fuzzy',
          'weak',
          `${q(row.account)} becomes ${key}, which is one edit from ${hit.key} (${q(idx.accounts.get(hit.id)?.accountNo ?? '')}): ${EDIT_WORDS[hit.edit]}.`,
        ),
      );
    }
  }
  return [...hits.values()];
};

const RULE_FUNCTIONS: Record<RuleId, RuleFn> = {
  exact: exactRule,
  normalised: normalisedRule,
  amount_date: amountDateRule,
  phone: phoneRule,
  name: nameRule,
  fuzzy: fuzzyRule,
};

const CONFIDENCE_ORDER: Confidence[] = ['weak', 'plausible', 'strong', 'exact'];

function bump(c: Confidence): Confidence {
  const i = CONFIDENCE_ORDER.indexOf(c);
  return CONFIDENCE_ORDER[Math.min(i + 1, CONFIDENCE_ORDER.indexOf('strong'))] ?? c;
}

/** Combines the evidence from every rule that fired into one ranked candidate per account. */
export function mergeCandidates(all: Candidate[]): Candidate[] {
  const byAccount = new Map<number, Candidate>();
  for (const c of all) {
    const prev = byAccount.get(c.accountId);
    if (!prev) {
      byAccount.set(c.accountId, { ...c, evidence: [...c.evidence] });
      continue;
    }
    prev.evidence.push(...c.evidence);
  }
  const merged = [...byAccount.values()].map((c) => {
    const ruleCount = new Set(c.evidence.map((e) => e.rule)).size;
    const best = c.evidence.reduce<Confidence>(
      (acc, e) =>
        CONFIDENCE_ORDER.indexOf(e.confidence) > CONFIDENCE_ORDER.indexOf(acc) ? e.confidence : acc,
      'weak',
    );
    // Two independent rules pointing at the same account raise confidence one step, never to "exact".
    return { ...c, confidence: ruleCount >= 2 && best !== 'exact' ? bump(best) : best };
  });
  const ruleRank = (c: Candidate) =>
    Math.min(...c.evidence.map((e) => RULES.findIndex((r) => r.id === e.rule)));
  return merged.sort(
    (a, b) =>
      CONFIDENCE_ORDER.indexOf(b.confidence) - CONFIDENCE_ORDER.indexOf(a.confidence) ||
      new Set(b.evidence.map((e) => e.rule)).size - new Set(a.evidence.map((e) => e.rule)).size ||
      ruleRank(a) - ruleRank(b) ||
      a.accountId - b.accountId,
  );
}

/**
 * Runs every rule in order and decides what happens to the payment. It is accepted on its own only when the
 * first rule that finds anything finds exactly one account, that rule is allowed to accept, and it is switched on.
 */
export function matchPayment(row: PaymentInput, idx: MatchIndex): MatchOutcome {
  const ordered: { rule: RuleId; found: Candidate[] }[] = [];
  for (const rule of RULES) {
    const found = RULE_FUNCTIONS[rule.id](row, idx);
    if (found.length > 0) ordered.push({ rule: rule.id, found });
  }
  const candidates = mergeCandidates(ordered.flatMap((o) => o.found)).slice(0, MAX_SUGGESTIONS);
  const first = ordered[0];
  if (first && first.found.length === 1 && ruleAutoAccepts(first.rule, idx.settings)) {
    const only = first.found[0] as Candidate;
    const ev = only.evidence[0] as Evidence;
    return {
      state: 'matched',
      accepted: {
        accountId: only.accountId,
        rule: first.rule,
        confidence: ev.confidence,
        reason: ev.text,
      },
      candidates,
      note: ev.text,
    };
  }
  if (candidates.length > 0) {
    const ambiguousRule = first && first.found.length > 1;
    return {
      state: 'suggested',
      candidates,
      note: ambiguousRule
        ? `More than one account fits (${RULE_BY_ID[first.rule].name.toLowerCase()}). A person must choose.`
        : `Not accepted automatically: the best evidence is “${RULE_BY_ID[first?.rule ?? 'fuzzy'].name.toLowerCase()}”, which only suggests.`,
      exceptionKind: ambiguousRule ? 'ambiguous' : 'doubtful',
    };
  }
  const text = row.account.trim();
  return {
    state: 'unmatched',
    candidates: [],
    note:
      text === ''
        ? 'No account number was given and nothing else identified the customer.'
        : `${q(row.account)} matches no account and nothing else identified the customer. Held, not guessed.`,
    exceptionKind: text === '' ? 'no_account_text' : 'unknown_account',
  };
}
