# Decisions

Short ADRs. Each: context, options, decision, consequences.

## ADR-1: Pattern A, with a typed service instead of an HTTP layer

**Context.** The standards ask for real server code running in the browser, SQLite as WebAssembly, state in IndexedDB.
The reference repos put Hono routes in front and answer `fetch('/api/*')` inside the page.
**Options.** (a) Hono routes in the worker, as the references do; (b) a typed service module (`src/engine/service.ts`)
called over a message channel.
**Decision.** (b). The product has no remote client, no auth boundary and no HTTP semantics worth keeping, so routes would
only add a serialisation layer and a dependency. The service is plain TypeScript over a repository interface; it would run
unchanged behind Hono on a Worker later.
**Consequences.** One fewer dependency; the "server code" is the engine and SQL, which is what the invariants live in. It is
a deviation from the letter of Pattern A, recorded here and in `docs/ACCEPTANCE.md`.

## ADR-2: sql.js (SQLite WASM), loaded lazily, in a Web Worker

**Context.** Invariants (one match per payment, append-only decisions, frozen periods) are best held by the database.
10,000 rows must not freeze the page. First load budget is 150 KB of JavaScript.
**Options.** Plain arrays in memory; IndexedDB object stores; `sql.js`; `@sqlite.org/sqlite-wasm`.
**Decision.** `sql.js` inside a module Web Worker. The worker, the sql.js code and the WASM file are fetched only when the
user first loads data or opens saved data. The landing page ships none of it.
**Consequences.** Constraints and triggers do real work. The database is exported to IndexedDB after changes (debounced), so a
crash can lose the last half second of decisions (accepted, stated). FTS5 is not needed. The engine adds about 0.4 MB transfer
after first use; it is cached for offline use.

## ADR-3: Integer cents, Nairobi time, an injected clock

**Decision.** Money is `bigint`-free integer cents (safe up to 2^53); decimal strings are parsed by hand, never through
`parseFloat`. Statement times are parsed as Nairobi local time (UTC+3, no daylight saving), stored as UTC milliseconds, shown
with `Intl` `en-KE` and `Africa/Nairobi`. Every function that needs "now" receives a clock.
**Consequences.** The sample and tests are deterministic. If an export is in UTC the user must pick that in the mapping step
(an option, default Nairobi).

## ADR-4: Rules are pure functions with metadata; the engine owns order and acceptance

**Decision.** Each rule is `(row, index) => Candidate[]` with a static descriptor: id, name, plain explanation, whether it may
auto-accept, whether the user may turn auto-accept on. Order is data, not control flow. The engine accepts a row on its own only
when the first rule that fires (a) returns exactly one candidate, (b) is allowed to auto-accept, and (c) is switched on.
Exact and normalised are on by default and cannot be switched off from the UI; amount-and-date and known-phone can be switched
on; fuzzy and name rules cannot.
**Consequences.** Adding a rule means adding a function, a descriptor and a test table. Explanations in the UI come from the
descriptors, so the rules page cannot drift from the code.

## ADR-5: Confidence is a word, not a number

**Decision.** `exact`, `strong`, `plausible`, `weak`. A percentage would invent precision the data does not have.
**Consequences.** The reason string carries the inputs (the two normalised keys, the amounts compared, the distance).

## ADR-6: The reconciliation buckets are a partition of the rows, checked by construction and by assertion

**Decision.** Every row is in exactly one state: `matched`, `suggested` or `unmatched` (together: awaiting a person),
`parked`, `excluded`. Buckets are sums of signed amounts. `buildReconciliation` asserts the buckets add up to the sum of all
rows and throws a typed error otherwise; the UI shows a refusal, not a number.
**Options.** Treat the statement total as the file's own control total. **Rejected** as the only check because exports may not carry one.
The user may type a control total at import; a difference is shown and must be acknowledged with a reason before the period can close.
**Consequences.** Duplicates and failed rows stay in the total (the file as listed) and appear under "Excluded" with their reason.
Distinct money received is shown separately.

## ADR-7: Allocation is exact-balance first, then oldest first

**Decision.** When an account is chosen, the payment goes to an open invoice whose outstanding balance equals the payment
(oldest such invoice), otherwise to open invoices oldest-due first; any remainder is a visible credit. The user can override
with an explicit split. Allocations are stored per payment (`splits`), never recomputed.
**Consequences.** Result depends on the order decisions are made in; each split carries its reason so the order can be read back.

## ADR-8: Pagination, not virtualisation

**Context.** Large tables must keep headings, landmarks and table semantics.
**Decision.** Real `<table>` elements with 50 rows a page, paged from the worker with `LIMIT/OFFSET`.
**Consequences.** Cheap, accessible, testable. The review queue shows one item at a time with the list beside it.

## ADR-9: CSP by meta tag; no inline script or style attributes

**Decision.** GitHub Pages cannot send headers, so the policy is a `<meta>` tag: scripts, styles and workers from self only,
`wasm-unsafe-eval` for the SQLite module, `connect-src 'self'`. Dynamic styling uses CSSOM and classes, never `style` attributes
in markup.
**Consequences.** `frame-ancestors` and HSTS are not available; recorded as residual risk.

## ADR-10: Own link checker and secret scan, no new dependency

**Decision.** `scripts/check-links.mjs` and `scripts/secret-scan.mjs` are small Node scripts run by package scripts and CI.
Lighthouse, axe and Playwright are dev dependencies.
**Consequences.** Less coverage than a dedicated secret scanner. Acceptable for a repo that holds no secrets by design.

## ADR-11: Evidence shared by many accounts is silent

**Context.** The first version of the amount-and-date rule returned every account with an open invoice for the payment's amount. With 1,500 customers on five plan prices, that was hundreds of accounts per payment: 1,094,428 suggestion rows for 4,000 payments, and a 20 second match for 10,000 rows. It was also useless to a person.
**Decision.** A rule that finds more than three accounts (amount, phone, name) says nothing, and at most six suggestions are kept per payment. The Help page says so.
**Consequences.** 4,000 rows match in 0.65 s. A payment of a very common amount with a blank reference gets no suggestion from that rule; that is the honest answer, since the amount alone does not identify anyone.

## ADR-12: Two tabs are warned about, not prevented

**Context.** Each tab loads its own copy of the database from IndexedDB and saves it whole, so the last save wins.
**Options.** (a) Ignore it. (b) Use the Web Locks API to allow one tab. (c) Warn when another tab answers on a BroadcastChannel.
**Decision.** (c). It costs a few lines, makes a silent loss visible, and does not stop a person who has a reason to look at the data in two windows.
**Consequences.** A determined or inattentive user can still overwrite work. Listed as a limit in the README and in `docs/THREATS.md`.

## ADR-13: The first page of a visit keeps keyboard focus where the browser put it

**Decision.** Moving focus to the heading happens on every page change after the first. On the first page the first Tab reaches the skip link. The skip link focuses the main region without touching the address, because the hash holds the page name.

## What I would change with more time

1. **A passcode with encryption at rest** (WebCrypto, key derived from a phrase) so a shared computer does not expose the data.
2. **A database file download and restore**, so the work survives clearing browser data and moves between machines.
3. **A learned prefix list per business** from accepted fuzzy matches, instead of the fixed list plus a typed business prefix.
4. **Distance 2 for long accounts** with a deletion-neighbourhood index; today the fuzzy rule stops at distance 1.
5. **A real export fixture** from the owner's consenting business, replacing the synthetic layout, and a test per real header set.
6. **Virtualised tables** for people who want to scroll 10,000 rows; pagination was chosen for accessibility, not because it is better.
