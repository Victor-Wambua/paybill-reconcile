# Changelog

All notable changes are kept here, in the style of [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [0.1.0] - 2026-11-30

First release. A demo on synthetic data.

### Added

- CSV import of a paybill statement with a column-mapping step, auto-detected headers, a saved mapping per header layout, date-layout detection (year first, day first, month first, month names), a Nairobi or UTC time zone, a typed statement total to check against, and set-aside rows that can be exported.
- CSV import of what customers owe (accounts and invoices).
- Six matching rules in a Web Worker, each a pure function with a plain-language reason: exact account number, account number after tidying, amount and date, known payer phone, name typed as the reference, one-character slip. Confidence as words.
- A review queue with filters, search, keyboard shortcuts, accept, choose another account, split across invoices, park, not ours, undo as a new decision, bulk accept of clear leaders.
- Handling of duplicates (by receipt, across files), reversals (linked to the original, in the same or a later file), failed rows, zero amounts and money out, overpayments as credit and underpayments against the invoice.
- A reconciliation that adds up to the statement total or refuses to show, an unexplained figure, ageing, credits, per-customer statements, a comparison with the previous period, five CSV exports (phone numbers masked by default) and a print stylesheet.
- Period close with a checksum of the files and totals, a refusal to load the same file again, and an audited reopen.
- An append-only decision log and audit log enforced by database triggers; closed periods frozen by triggers.
- Offline use after one visit, a "new version is ready" bar, a Reset demo control, and a warning when the app is open in a second tab.
- Light and dark themes, a print stylesheet, forced-colours and reduced-motion support.

### Known gaps

- The sample statement layout is synthetic and not checked against a real export.
- No passcode or encryption at rest; no database download and restore.
- Two tabs overwrite each other; the app warns but does not prevent it.
- Not verified on physical devices, with screen readers, or in Samsung Internet.
