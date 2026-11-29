# Product definition: Paybill Reconcile

Written before the code. Everything here marked **assumption** has not been validated with a real user.

## Problem

A business on an M-Pesa paybill ends the month with a statement of hundreds or thousands of rows and a customer
list in a spreadsheet. Customers type the account number wrongly (spaces, lower case, a prefix, a swapped digit, a
name instead of a number), pay twice, pay one amount for several invoices, or pay on behalf of someone else. The
bookkeeper matches by eye. Nobody can say how many shillings are unexplained, and the auditor cannot see why a
payment was credited to a customer.

Who loses what, and when: the customer who paid but is chased for it (at the chase, mid-month); the business that
credits the wrong customer and discovers it at the audit (at month end, or later); the bookkeeper who spends days
on the exceptions (every close).

## Users and context

| Persona                        | Device and place             | Connectivity                | Needs                                                                                   |
| ------------------------------ | ---------------------------- | --------------------------- | --------------------------------------------------------------------------------------- |
| Accounts clerk or bookkeeper   | Laptop, office, spreadsheets | Office wifi, sometimes none | Match thousands of rows fast, work the doubtful ones by keyboard, export the exceptions |
| Business owner or finance lead | Phone and laptop             | Mobile data                 | The unexplained figure, the exceptions, a one-page summary                              |
| Auditor                        | Laptop                       | Any                         | See why each match was made and who decided it                                          |

Context of use: month end, a deadline, a statement exported from the paybill portal, a shared office computer. Power
cuts and patchy data are normal, so the tool must work offline once opened and never lose a half-finished review.

## Jobs to be done

1. When the month ends, tell me which payments belong to which customer, so I can post receipts.
2. When a payment is doubtful, show me why and what the options are, so I can decide quickly and defensibly.
3. When I report to the owner or the auditor, give me one figure for what is unexplained and a trail for every decision.

## Core flows

Steps counted in `docs/UX-REVIEW.md`.

1. **Load the statement.** Drop or paste a CSV. A column-mapping step auto-detects common headers and remembers the
   mapping. Failure paths: unreadable file, missing columns, a different date format, an amount of zero or a negative
   amount, a very long account string, the same file twice, two files that overlap in dates, a total that does not
   reconcile with the one the user typed from the statement.
2. **Load what is owed.** Accounts and invoices as CSV, or the sample data.
3. **Match.** Six rules run in order in a Web Worker. Only exact and normalised account numbers (and rules the user
   turns on) can accept on their own. Everything else is a suggestion with a reason.
4. **Review.** A queue of doubtful and unmatched rows. Accept, choose another account, split across invoices, mark as
   not ours, park. Keyboard shortcuts. Bulk accept for a filtered set. Undo is a new decision.
5. **Special cases.** Duplicate receipts, reversals linked to their original, one payment for several invoices,
   overpayment as a visible credit, underpayment shown against the invoice, unknown accounts held (not guessed).
6. **Reconcile and report.** Matched, accepted-after-review, parked, unmatched and excluded add up to the statement
   total exactly, or the app refuses to show it. Per-customer statement, ageing, three exports, a printable summary.
7. **Close the period.** Freeze with the file checksum and the totals; re-importing the same file is refused; an
   audited reopen exists.

## Scope

In: CSV import with mapping, six matching rules with explanations, review queue, splits and credits, reconciliation
identity, ageing, exports, period close, local storage in the browser, offline use.

## Non-goals (and why)

- **No connection to Safaricom, a bank or an accounting package.** The statement is a file the user already has. A
  connection would need credentials, a server and a regulatory relationship this project does not have.
- **No money is moved or requested.** The payments section of the quality bar is not applicable.
- **No server and no sync.** The main safety property is that there is no server to breach. The cost is that the data
  lives in one browser on one device.
- **No guarantee a match is correct.** Doubtful rows exist to be looked at by a person.
- **No accounting or tax advice.** Not legal advice; confirm with a professional.
- **No multi-user roles.** One browser, one operator name typed by the user. Decisions record that name, which is a label, not
  authentication.
- **No claim to read Safaricom's current export.** The sample file is synthetic and its layout was not verified against a
  live export. The mapping step exists because layouts differ and change.

## Assumptions and risks (all unvalidated)

| #   | Assumption or risk                                                                                                       | How to validate with real users                                                             |
| --- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| A1  | Real paybill exports can be mapped to the canonical columns (receipt, time, amount, account, status) by choosing headers | Take three real exports from three businesses and map them without code changes             |
| A2  | Most payment errors are one of: case, spaces, punctuation, a prefix, one wrong or swapped character                      | Sample 200 real mismatched rows (with the owner's consent) and classify them                |
| A3  | A bookkeeper will accept "suggestion only" for fuzzy matches and not want auto-accept                                    | Watch five clerks work a month; count overrides                                             |
| A4  | 10,000 rows is a realistic upper bound for one month                                                                     | Ask five businesses their monthly row counts                                                |
| A5  | Browser storage is acceptable to the business for a working copy                                                         | Ask the owner and the auditor; see the privacy note                                         |
| A6  | Time zone of the export is Nairobi (UTC+3)                                                                               | Compare a known payment's time with the phone's SMS time                                    |
| R1  | Clearing browser data loses the work                                                                                     | Mitigated by exports and the period-close summary; consider a download of the database file |
| R2  | A user trusts a "strong" match that is wrong                                                                             | Reasons shown for every match; ambiguity blocks auto-accept                                 |

## Success measures (hypotheses, not results)

- Share of rows settled without a person: target to be set from real data; the synthetic sample gives 80 % as an illustration only.
- Time to work a 100-row exception queue by keyboard: hypothesis under 10 minutes.
- Unexplained shillings at close: should fall to zero or to a list the owner can name.
- Wrong auto-accepts found at audit: hypothesis zero for exact and normalised rules.

## Regulatory and ethical notes

Not legal advice; confirm with a professional.

- **Data Protection Act 2019 (Kenya).** A real statement holds names and phone numbers, which are personal data. The
  business is the data controller and must have a lawful basis, tell people what it does with their data, keep only what it
  needs, secure it, and delete it when it is no longer needed. This app helps by design: nothing is uploaded, phone numbers are
  masked on screen and in exports unless the user turns the full number on, and one control clears the local database. It does
  not replace the business's own obligations.
- **Minimisation.** The app asks for the fields it uses; payer name and phone are optional.
- **Retention.** The database stays in the browser until the user clears it. There is no automatic expiry. The Help page
  says so.
- **Fair treatment.** A doubtful payment is held for a person, never guessed; a customer is not marked as owing because
  the matcher could not find their payment. Unmatched money is shown as unexplained, not as a debt of anyone.
- **Demo data** is synthetic. Sample phone numbers begin `2540`, a prefix no Kenyan number can have, so none belongs
  to a real person.
