# Paybill Reconcile

Match an M-Pesa paybill statement to what customers owe, in the browser, with an explanation for every match.

[Live demo](https://victor-wambua.github.io/paybill-reconcile/) | [Source](https://github.com/Victor-Wambua/paybill-reconcile) | [Case study](docs/CASE-STUDY.md)

| Phone, review queue                                                      | Phone, one payment explained                                                                     | Desktop, the reconciliation                                              |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| ![Review queue on a 390 px phone](docs/screenshots/review-390-light.png) | ![A suggestion with its reasons on a 390 px phone](docs/screenshots/review-detail-390-light.png) | ![The proof table at 1440 px](docs/screenshots/reconcile-1440-light.png) |

Dark theme, every width from 320 to 1920 px and every state: [docs/screenshots](docs/screenshots).

## What it is, and who it is for

A business on an M-Pesa paybill ends the month with a statement of hundreds or thousands of rows and a customer list in a spreadsheet. Customers type the account number wrongly, pay twice, pay one amount for two invoices, or pay for someone else. This app takes the statement and the list of what is owed and:

- matches each payment to a customer and an invoice by six rules, in order, each with a reason in plain words;
- accepts on its own only when the account number is exactly right, or right after tidying case, spaces and punctuation, and only when one account fits;
- queues everything else (typos, names typed as references, unknown accounts, duplicates, reversals) for a person, with suggestions and a clear action;
- shows a reconciliation whose parts add up to the statement total to the shilling, or refuses to show it;
- keeps an append-only log of who decided what and why, and freezes a period when it is closed.

For an accounts clerk, a finance lead and an auditor. All the data stays in the browser: there is no server.

**This is a demo on synthetic data.** The sample statement and customers are invented. The sample layout is synthetic and was **not checked against a live Safaricom export**; loading a file has a column-mapping step because layouts differ and change. Nothing connects to Safaricom, a bank or an accounting package, and no money is moved or requested.

## Try this (about three minutes)

1. Open the [live demo](https://victor-wambua.github.io/paybill-reconcile/) and choose **Load the sample statement and accounts** (2,000 rows, 1,500 customers).
2. **Run matching** and read the summary: matched exactly, matched after tidying, suggestions, no match.
3. Open the **review queue**. Accept a weak suggestion, split one payment across two invoices, park one row.
4. In **Excluded**, find a duplicate receipt and a reversal and read how each was handled.
5. Open **Reconcile**: the parts add up to the statement total. Unexplained money is shown as a figure.
6. Export the exceptions and the month-end summary, or print it.
7. **Close the period**, then try to load the same statement again: it is refused.

**Reset demo** (in the banner's Details, and on Help) deletes everything kept in your browser.

## How it works

```
 CSV file ──► page (React, no data logic)
                │  typed messages only
                ▼
        Web Worker ───────────────────────────────────────────────┐
          │ parse CSV · apply column mapping · classify rows       │
          │ plan: duplicates, reversals, failed, money out         │ loaded only when
          │ match: six pure rules in order, suggestions ranked     │ data is first used
          │ allocate: exact-balance invoice, else oldest first     │ (44 KB + 341 KB gzip)
          ▼                                                        │
     sql.js (SQLite as WebAssembly)                                │
       constraints and triggers hold the invariants                │
          ▼                                                        │
     IndexedDB: one record, the SQLite file ◄──────────────────────┘
```

- **The page** (94 KB of JavaScript gzipped, 103 KB for the whole first load) draws screens and sends commands. It holds no matching logic.
- **The worker** owns the database. Parsing, planning, matching and every query run there, so the page stays responsive: during a 10,000-row match the the longest main-thread stall was 2 ms (11 ms with the page's CPU throttled 4x).
- **The rules** in `src/domain/rules.ts` are pure functions with a descriptor each (name, plain explanation, whether it may accept on its own). The Help page prints the descriptors, so it cannot drift from the code.
- **The database** refuses what the rules forbid: one match per payment, an edited or deleted decision, a change to a closed period (`src/engine/schema.ts`).
- **Pattern A** of the portfolio (real server code in the browser, SQLite as WebAssembly, IndexedDB). It uses a typed service in place of Hono routes: see `docs/DECISIONS.md`, ADR-1.

### The rules, in order

| #   | Rule                                                                                  | Accepts on its own?                |
| --- | ------------------------------------------------------------------------------------- | ---------------------------------- |
| 1   | Exact account number                                                                  | Yes                                |
| 2   | Account number after tidying (case, spaces, punctuation, ACC, A/C, a business prefix) | Yes, when exactly one account fits |
| 3   | Amount and date fit one open invoice                                                  | Only if you switch it on           |
| 4   | Known payer phone (paid this account before)                                          | Only if you switch it on           |
| 5   | Customer name typed as the reference                                                  | Never                              |
| 6   | Account number one typing slip away                                                   | Never                              |

Confidence is a word (exact, strong, plausible, weak), not a percentage. Two different rules agreeing raise the word by one step, never to exact.

## Run it locally

Node 22.13 or later.

```bash
git clone https://github.com/Victor-Wambua/paybill-reconcile.git
cd paybill-reconcile
npm ci
npm run dev
```

Open <http://localhost:4311/>. Other commands:

```bash
npm run check          # lint, typecheck, unit and property tests, build
npm run build          # production build into dist/
npm run samples        # regenerate public/samples from the seeded generator
```

## Tests

| Command                                                                                     | What it runs                                                                                                                                           |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm test`                                                                                  | 269 unit, integration and property tests (Vitest) against the real SQLite engine                                                                       |
| `npm run test:coverage`                                                                     | the same, with coverage                                                                                                                                |
| `npm run test:e2e`                                                                          | Chromium end-to-end tests: the whole guided path, keyboard walk, undo, reset, reload, offline, no-network, privacy, layout at nine widths, preferences |
| `npm run test:engines`                                                                      | the core specs in Firefox and WebKit                                                                                                                   |
| `npm run axe`                                                                               | axe on every view at 320 and 1440 px, light and dark                                                                                                   |
| `npm run screenshots`                                                                       | regenerates `docs/screenshots` (all widths, both themes, every state)                                                                                  |
| `npm run perf`                                                                              | the 10,000-row run, with and without a 4x CPU throttle                                                                                                 |
| `npm run lighthouse`                                                                        | Lighthouse, mobile profile                                                                                                                             |
| `npm run links`, `npm run secrets`, `npm run audit`, `npm run contrast`, `npm run licenses` | link check, secret scan, dependency audit, computed contrast, licence list                                                                             |

The property tests generate random statements and random decision sequences, then check that the buckets add up to the statement total exactly, no payment is matched twice, splits sum to the payment, no invoice is overpaid, and only rules allowed to accept on their own ever did. A test records every network request in a full run and finds none to another host.

For Playwright on a machine where the bundled browser build does not match, set `CHROME_PATH` to a Chromium executable.

## What is verified, and what is not

Labels: **script** = checked by an automated command; **builder browser** = looked at by the builder in a real browser engine; **not verified** = not checked.

| Claim                                                                | Evidence                                                                                                                                               | Label                   |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| Totals add up exactly on randomised statements                       | `tests/properties.test.ts` (three properties, 100 generated runs)                                                                                      | script                  |
| Domain logic coverage                                                | 99.0 % lines, 92.9 % branches; engine 96.7 % lines, 86.0 % branches (`npm run test:coverage`)                                                          | script                  |
| Nothing leaves the browser                                           | `e2e/no-network.spec.ts` (all requests to the page's own host, no non-GET, no body), `tests/no-network-static.test.ts`, CSP `connect-src 'self'`       | script                  |
| 10,000 rows, page CPU throttled 4x (the worker was not slowed by it) | import 1.2 s, match 1.3 s, longest page stall 11 ms ([docs/perf-results.json](docs/perf-results.json))                                                 | script, lab             |
| First load                                                           | 103 KB transfer, 94 KB JavaScript gzipped; Lighthouse mobile 100 / 100 / 100 / 100 ([docs/lighthouse/summary.json](docs/lighthouse/summary.json))      | script, lab             |
| Accessibility                                                        | axe: 0 serious or critical, 0 minor, 24 view runs ([docs/ACCEPTANCE.md](docs/ACCEPTANCE.md)); contrast computed ([docs/CONTRAST.md](docs/CONTRAST.md)) | script                  |
| Works in Chromium, Firefox, WebKit                                   | 24 runs in Firefox and WebKit, the Chromium suite (20 tests)                                                                                           | script                  |
| Looks right at 320 to 1920 px, light and dark                        | [docs/screenshots](docs/screenshots)                                                                                                                   | builder browser         |
| Keyboard-only walk of the queue                                      | `e2e/flow.spec.ts` and the notes in [docs/UX-REVIEW.md](docs/UX-REVIEW.md)                                                                             | script, builder browser |
| Works offline after one visit                                        | `e2e/offline.spec.ts`                                                                                                                                  | script                  |
| Real Safaricom export layout                                         | not checked; the sample is synthetic                                                                                                                   | **not verified**        |
| Physical phone, tablet, desktop                                      | owner checklist in [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md)                                                                                            | **not verified**        |
| Screen readers (VoiceOver, TalkBack, NVDA)                           | owner script in [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md)                                                                                               | **not verified**        |
| On-screen keyboard hiding a field on a phone                         | reasoned from layout only                                                                                                                              | **not verified**        |
| Samsung Internet                                                     | engine tests only                                                                                                                                      | **not verified**        |
| The worker under a 4x slowdown                                       | not checked; see [docs/CASE-STUDY.md](docs/CASE-STUDY.md)                                                                                              | **not verified**        |

## Failure modes

| What happens                                                        | What the app does                                                                                                |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| The file is empty, binary or has only a header                      | A plain message; nothing is loaded                                                                               |
| A column is missing or mapped twice                                 | The mapping step names the field and blocks loading                                                              |
| The date layout differs, or day and month are ambiguous             | Auto-detected; an ambiguous or mixed file is flagged and day first is assumed, never silent                      |
| A row has an unreadable amount, date or receipt                     | Set aside with a reason; loading needs an explicit agreement; the rows can be exported                           |
| An amount of zero, a negative amount, money out                     | Excluded by rule and shown in the reconciliation under its reason                                                |
| A failed or unknown status                                          | Failed is excluded; unknown is parked for a person                                                               |
| The statement total does not match the one typed from the statement | The difference is shown and a reason is required to load and to close                                            |
| The same file is loaded twice                                       | Refused, naming when it was loaded (checksum)                                                                    |
| Two files overlap in dates                                          | A receipt is counted once; the repeats are kept and shown as duplicates                                          |
| A reversal arrives, in the same file or later                       | Linked to its original; the pair nets to zero; a matched original is un-matched with a logged decision           |
| A very long account string                                          | Kept whole (up to 1,000 characters), shown cut, matched on its tidied form                                       |
| Two accounts read alike once tidied                                 | Never accepted on their own; the owed-list import warns                                                          |
| The page is reloaded or the tab closed mid-work                     | Work is saved about 0.4 s after each change, and when the tab is hidden; the last 0.4 s can be lost              |
| Browser storage is full or blocked                                  | The app keeps working in memory and shows "Not saved on this device"; exports still work                         |
| The clock is wrong                                                  | Decision times use the device clock; statement times are used as given (Nairobi)                                 |
| Two tabs act at once                                                | Each tab has its own copy and the last save wins. The app warns when it sees another tab; it does not prevent it |
| The network drops                                                   | Nothing depends on it after the first visit; the app opens offline                                               |
| A closed period is touched                                          | Refused by the database as well as the screens; reopening is an audited decision                                 |
| The totals fail to add up (a bug)                                   | The reconciliation refuses to render and says so                                                                 |

## Limits and non-goals

- No connection to Safaricom, a bank or an accounting package; no money is moved or requested.
- No server, no sync, no multi-user roles: "who" is a name typed by the user, a label and not a login. No passcode: anyone who can open the browser profile can open the data.
- The decision log is a working log, not a notarised record.
- The fuzzy rule stops at one character; long accounts could allow two.
- Tables are paged (50 rows), not virtualised, to keep headings, landmarks and table semantics.
- Not accounting, tax or legal advice. A real statement holds personal data: your business has duties under the Data Protection Act 2019; confirm with a professional.

## Roadmap

A real export fixture from a consenting business; a database download and restore; encryption at rest with a passcode; learned prefixes per business; distance 2 for long accounts. Reasons in `docs/DECISIONS.md`.

## Documents

[Product definition](docs/PRODUCT.md) · [Threat model](docs/THREATS.md) · [Decisions](docs/DECISIONS.md) · [UX review](docs/UX-REVIEW.md) · [Acceptance](docs/ACCEPTANCE.md) · [Operations](docs/OPERATIONS.md) · [Case study](docs/CASE-STUDY.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Licence

MIT. See [LICENSE](LICENSE).
