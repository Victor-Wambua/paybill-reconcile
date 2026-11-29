# Case study: Paybill Reconcile

## Problem

A business on an M-Pesa paybill gets a statement of thousands of rows a month and a customer list in a spreadsheet. Customers type the account number wrongly, pay twice, pay one amount for several invoices, or pay for someone else. The accountant matches by eye, and nobody can say how many shillings are unexplained. The brief: match the statement to what is owed, explain every match, keep a trail, and make the totals add up exactly, all in the browser so there is no server to breach.

## Constraints

- No data may leave the browser, and a test must prove it.
- The sample statement is synthetic; the real export layout is unverified, so a mapping step is part of the product.
- First load under 150 KB of JavaScript, with a database engine of about 340 KB gzipped that must wait until it is needed.
- 10,000 rows on a throttled CPU, with the page staying responsive.
- A phone is a first-class device, and a numbers-first screen must not break a figure across lines.

## Key decisions and trade-offs

(Full records in [DECISIONS.md](DECISIONS.md).)

- **SQLite in a worker, not arrays.** The invariants (one match per payment, append-only decisions, frozen periods) are constraints and triggers, so a bug in the screens cannot break them. The price is a 340 KB WebAssembly file, paid only on first use and cached for offline.
- **Rules as pure functions with descriptors.** Each rule has a test table and a plain explanation that the Help page prints, so the explanation cannot drift from the behaviour. Only exact and tidied-exact accept on their own; fuzzy and name rules cannot be switched on at all.
- **Confidence as a word.** A percentage would invent precision the data does not have.
- **Buckets as a partition, asserted.** Every row is in one state; `buildReconciliation` throws if the parts differ from the rows, and the screen shows a refusal instead of a number.
- **Pagination over virtualisation.** Real tables with headings and landmarks matter more than scrolling 10,000 rows.
- **A typed service instead of Hono routes.** There is no remote client or HTTP semantics to keep, so routes would only add a dependency.

## What went wrong, and how it was found

1. **Matching took 20 seconds for 10,000 rows.** Profiling the SQL by statement showed 1,094,428 inserts into `suggestions` for 4,000 rows: the amount rule suggested every account with an invoice for a common amount (hundreds of them). Evidence shared by more than three accounts is noise, so the rules now stay silent beyond three candidates and at most six suggestions are kept per payment. 4,000 rows now take 0.65 s. The Help page says so.
2. **The Data page was wider than the screen.** The layout test reported a page 395 px wide at 320 px, growing with the window. A visually hidden file input was matching a later, more specific `width: 100%` rule and sitting absolutely positioned. It also explained odd behaviour under phone emulation. Fixed with a positioned parent and a stronger hidden-input rule; the layout test now runs nine widths over every page.
3. **A filter that hid rows invisibly.** The screenshot run saw "Excluded: 0 of 0" because a "best suggestion" filter set earlier persisted after the control that showed it had gone. The filter now applies only in the queue where it is visible.
4. **Hidden text outside landmarks and a wide table at 320 px.** axe found the live region and the demo banner outside any landmark, and the ledger table scrolled sideways at 320 px. The banner moved into the header, the live region into the main region, and the row counts moved under their labels on phones.
5. **A social preview whose figures did not add up.** The first picture of the proof table summed to a thousand shillings more than its total, in a tool whose point is that it adds up. Caught by reading it, fixed, and the figures are labelled illustrative.
6. **A bot's TypeScript 7 pull request failed `npm ci`.** `typescript-eslint` does not accept it yet. The pull request was closed with the reason and major TypeScript bumps are held.
7. **A WebKit failure that was a test race**, not a product fault: a reload followed at once by a navigation. The tests now wait for the page before navigating. Firefox exposed a strict-mode ambiguity from the live region for the same reason.

## Results

Measured, lab, on the builder's machine (not a physical phone):

| Measure                            | Result                                                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Tests                              | 269 unit, integration and property tests; 20 Chromium end-to-end tests; 24 Firefox and WebKit runs; 4 axe projects over 24 view runs |
| Coverage                           | domain 99.0 % lines, 92.9 % branches; engine 96.7 % lines, 86.0 % branches                                                           |
| First load                         | 103 KB transferred, 94 KB of JavaScript gzipped, 6 requests                                                                          |
| Lighthouse (mobile)                | performance 100, accessibility 100, best practices 100, SEO 100; LCP 1.5 s, CLS 0, total blocking time 0                             |
| 10,000 rows, no throttle           | owed list import 0.4 s, statement import 1.2 s, match 1.3 s, review page 30 ms, reconciliation 82 ms, longest page stall 2 ms        |
| 10,000 rows, page CPU throttled 4x | owed list import 0.4 s, statement import 1.2 s, match 1.3 s, review page 52 ms, reconciliation 89 ms, longest page stall 11 ms       |
| Engine, loaded only on first use   | 45 KB (worker) plus 341 KB (WebAssembly), gzipped                                                                                    |

Caveat: Chromium's CPU throttle is applied to the page, not to the worker: the worker's times were the same with and without it (match 1.3 s both times), so they are unthrottled figures. A worker on a slow phone could be several times slower; by simple scaling 4x would be about 5 s to match 10,000 rows, during which the page stays responsive because the work is in the worker. That scaling is an estimate, not a measurement: **the worker under a 4x slowdown was not verified**.

## What I would do next

A real export from a consenting business as a fixture, and a test per real header set. A database download and restore so the work survives cleared browser data. A passcode with encryption at rest. Learned prefixes per business from accepted fuzzy matches. Distance two for long account numbers. And a short session with real clerks on three months of their own statements to replace the hypotheses in `PRODUCT.md` with measurements.
