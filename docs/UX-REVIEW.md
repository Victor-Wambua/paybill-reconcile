# UX review

Written by the builder against the quality bar, with the evidence named. It is a review by the person who made the thing, not a usability test: **no real user has used this**. Time-to-complete figures are hypotheses.

## 1. Nielsen's ten heuristics

| #   | Heuristic                                              | Where it is met, and where it is not                                                                                                                                                                                                                                                                                                                                                     |
| --- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Visibility of system status                            | Matching shows a progress bar and a count; every decision is announced in a live region ("Accepted. BB10620 credited."); the period state (open or closed) is on Reconcile and on every payment; "Not saved on this device" appears when storage fails. Not met: nothing shows when a change was last written to storage (the write is quiet, 0.4 s after the change).                   |
| 2   | Match between system and the real world                | The words are the clerk's: statement, receipt, account, invoice, park, not ours, credit. Amounts are `KES 1,250`; times are Nairobi. "Rule" appears on the Help page and in explanations, not as a control.                                                                                                                                                                              |
| 3   | User control and freedom                               | Every decision has an undo, and undo is itself a logged decision (`e2e/flow.spec.ts`, "a decision can be undone"). A closed period can be reopened with a reason. Choosing a different file is one click. Not met: bulk accept has no single undo (each payment is undone on its own).                                                                                                   |
| 4   | Consistency and standards                              | One button style, one table style, the same state words and shapes everywhere (`.state`). Native `dialog`, `select`, `input type=file`.                                                                                                                                                                                                                                                  |
| 5   | Error prevention                                       | A file already loaded is refused before import; unreadable rows need an agreement; a total that differs needs a reason; split lines are checked as they are typed ("Placed on invoices KES 3,500 of KES 8,500"); the database refuses a second match for a payment.                                                                                                                      |
| 6   | Recognition rather than recall                         | The queue shows what was typed, the best suggestion and the state in one row; suggestions carry their reasons; the "If accepted" line says where the money goes. Shortcuts are listed behind `?` and on Help.                                                                                                                                                                            |
| 7   | Flexibility and efficiency                             | `j`/`k`/`a`/`c`/`s`/`p`/`n`/`u`, `/` to search, bulk accept of clear leaders for a filtered set, a saved column mapping per header layout, the sample in one click.                                                                                                                                                                                                                      |
| 8   | Aesthetic and minimalist design                        | The first screen is the product and one primary button. Detail is behind buttons (banner Details, "Add a note", split and choose panels). The ledger is the only decorative idea, and it carries the proof.                                                                                                                                                                              |
| 9   | Help users recognise, diagnose and recover from errors | Messages say what happened and what to do ("Choose the column that holds the account reference."; "Say why, in a few words. It is kept in the decision log."). Screens: [mapping-missing-columns](screenshots/states/mapping-missing-columns.png), [error-empty-file](screenshots/states/error-empty-file.png), [detail-park-validation](screenshots/states/detail-park-validation.png). |
| 10  | Help and documentation                                 | A Help page prints the six rules from the code, the settings, privacy, shortcuts and limits. The banner's Details holds the guided path.                                                                                                                                                                                                                                                 |

## 2. Task success: steps counted

Steps are clicks, taps, choices or typed entries on a laptop or phone, counted from the stated start. Counted from the scripted run in `e2e/flow.spec.ts`; the elapsed times below are hypotheses for a person.

| Flow                             | Steps                                                                              | Hypothesis for a first-time person                                 |
| -------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Load the sample and run matching | 2 (load, run matching)                                                             | under 1 minute                                                     |
| Load your own statement          | 3 to 5 (choose file, check the mapping, optionally type the statement total, load) | 2 to 4 minutes the first time, under 1 minute with a saved mapping |
| Accept a suggestion              | 2 (open the payment, accept); 1 more with keyboard `j`, `a` on the next            | 10 to 20 seconds each                                              |
| Park a payment                   | 3 (Park, type a reason or tap a quick reason, Park)                                | 15 seconds                                                         |
| Split across invoices            | 5 to 6 (Split, find the account, check the lines, type a reason, save)             | 45 seconds                                                         |
| See that it adds up              | 1 (Reconcile)                                                                      | under 10 seconds                                                   |
| Export the exceptions            | 1                                                                                  | under 10 seconds                                                   |
| Close the period                 | 2 (Close, confirm)                                                                 | under 20 seconds                                                   |

Main flow hypothesis: a clerk working a 100-row exception queue by keyboard in under 10 minutes. Unvalidated.

## 3. States

Every state has a screenshot at 390 px in `docs/screenshots/states/`.

| State                                                                      | Screen                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First use, nothing loaded                                                  | [home-first-use-390-light](screenshots/home-first-use-390-light.png), [data-empty](screenshots/states/data-empty.png)                                                                                                                                                                                                                               |
| Empty review and reconcile                                                 | [empty-review](screenshots/states/empty-review.png), [empty-reconcile](screenshots/states/empty-reconcile.png)                                                                                                                                                                                                                                      |
| Loading and progress                                                       | the matching progress bar and the "Loading the sample" label; the 10,000-row run is too fast at lab speed to screenshot reliably (not screenshotted)                                                                                                                                                                                                |
| Error: unusable file                                                       | [error-empty-file](screenshots/states/error-empty-file.png), [mapping-missing-columns](screenshots/states/mapping-missing-columns.png)                                                                                                                                                                                                              |
| Warning: assumed layout, total mismatch                                    | [import-warnings](screenshots/states/import-warnings.png)                                                                                                                                                                                                                                                                                           |
| Partial: rows set aside                                                    | [import-unreadable-rows](screenshots/states/import-unreadable-rows.png)                                                                                                                                                                                                                                                                             |
| Success                                                                    | [data-loaded](screenshots/states/data-loaded.png), [match-summary](screenshots/states/match-summary.png)                                                                                                                                                                                                                                            |
| Zero results                                                               | [review-zero-results](screenshots/states/review-zero-results.png)                                                                                                                                                                                                                                                                                   |
| Very many items                                                            | the queue holds 529 rows in the sample and 10,000 in the performance run, paged by 50                                                                                                                                                                                                                                                               |
| Long text                                                                  | a 300-character reference in the sample file; shown cut with the whole value in the detail                                                                                                                                                                                                                                                          |
| One payment: suggestion, matched with its reason, excluded, parked, closed | [detail-suggestion](screenshots/states/detail-suggestion.png), [detail-matched-explained](screenshots/states/detail-matched-explained.png), [detail-excluded](screenshots/states/detail-excluded.png), [detail-park-validation](screenshots/states/detail-park-validation.png), [detail-closed-period](screenshots/states/detail-closed-period.png) |
| Panels                                                                     | [detail-choose-account](screenshots/states/detail-choose-account.png), [detail-split](screenshots/states/detail-split.png)                                                                                                                                                                                                                          |
| Reconciliation open and closed                                             | [reconcile-open](screenshots/states/reconcile-open.png), [reconcile-closed](screenshots/states/reconcile-closed.png), [data-closed-period](screenshots/states/data-closed-period.png)                                                                                                                                                               |
| Dialogs                                                                    | [close](screenshots/states/dialog-close-period.png), [reopen](screenshots/states/dialog-reopen.png), [demo details](screenshots/states/dialog-demo-details.png), [reset](screenshots/states/dialog-reset.png), [shortcuts](screenshots/states/dialog-shortcuts.png)                                                                                 |
| Preferences                                                                | [200 % text](screenshots/states/text-200-percent-detail.png), [landscape](screenshots/states/landscape-detail.png), [forced colours](screenshots/states/forced-colors-review.png), [print](screenshots/states/print-reconcile.png)                                                                                                                  |
| Offline                                                                    | opens from the cache after one visit (`e2e/offline.spec.ts`); there is no separate offline screen because nothing needs the network after the first load                                                                                                                                                                                            |
| Storage refused ("Not saved on this device")                               | built and tested in the service (`tests/service.period.test.ts`); not screenshotted, because the worker's storage cannot be blocked from outside the page                                                                                                                                                                                           |
| Another tab open                                                           | warning built and tested (`e2e/flow.spec.ts`); not screenshotted                                                                                                                                                                                                                                                                                    |
| Session expiry                                                             | not applicable: there is no session                                                                                                                                                                                                                                                                                                                 |

## 4. Content design

- Plain, concrete sentences; one voice; no exclamation marks, no "seamless", "powerful" or "effortless". Checked by reading every string in `src/ui/strings.ts` and the pages.
- Errors say what happened and what to do, beside the field (`aria-describedby`).
- Amounts are `KES 1,250` with tabular figures and a non-breaking space; a test (`e2e/layout.spec.ts`) checks that no figure wraps at nine widths.
- Times are Nairobi time and day-first ("03 Nov 2026, 14:19"). Due dates are written as dates, never as "in 3 days".
- All copy is in `src/ui/strings.ts` or in the rule descriptors (`src/domain/rules.ts`) so Kiswahili can be added. Numbers, currency and dates go through `Intl` with `en-KE`. Layouts were checked at 200 % text size (`e2e/preferences.spec.ts`), which is more than 40 % longer text.

## 5. Forms

Visible labels on every field; hints under labels; no placeholder used as a label; `inputmode` and `autocomplete` set (`decimal` for amounts, `search` for searches, `name` for the operator, `off` where the browser should not guess); validation as the user types in the mapping and split panels and on submit elsewhere; input kept on error; focus moved to the first invalid field on a missing reason; defaults that save a step (the best suggestion is the primary button, quick-reason chips). The app asks only for what it uses: payer name and phone are optional.

## 6. Feedback and safety

Every action is acknowledged in a live region. Destructive or irreversible actions (reset, close, reopen) use a dialog that states the consequence. A double submit is not possible: buttons are disabled while an action runs and the database refuses a second match. Undo exists for every decision.

## 7. Information hierarchy

On Reconcile the total and its parts come first, with a double rule under the total; the unexplained figure follows, in a callout with a word and a rule, not colour alone. On Review the amount is the first column and the largest figure on a payment. Secondary actions (Park, Not ours, Choose another account) are quieter than the primary Accept.

## 8. Not template-made

- No centred gradient hero, no row of three identical cards, no pill badges everywhere, no emoji or dingbats as decoration, no soft shadows, no stock icon rows, no purple-to-blue gradient.
- A point of view: a ledger. A serif for headings (system stack), tabular monospaced figures, hairline rules, a red margin line, a double rule under the total, one ink-blue accent, real tables for data.
- Status uses a word and a shape (filled circle, diamond, ring, dashed square, bar), never colour alone.

## 9. Accessibility in the review

Semantic landmarks (header, nav, main), one `h1` per view, captions and header scope on tables, a skip link, native `dialog` for focus trapping and Escape, a live region for status, visible focus ring, 44 px targets (tested), computed contrast ([CONTRAST.md](CONTRAST.md)), forced-colours and reduced-motion handling. Automated results are in [ACCEPTANCE.md](ACCEPTANCE.md). Screen readers were **not** run.

### Keyboard-only walkthrough (builder, Chromium)

Done by script (`e2e/keyboard.spec.ts`, `e2e/flow.spec.ts`) on the sample, and watched in Chromium: Tab order follows reading order; the skip link reaches the main region; on Review `Tab` reaches the filter buttons, the search box, the table links; `Enter` opens a payment and focus lands on its heading; `j`/`k` move between payments, `a` accepts, `p` opens the park panel and focuses its reason field, `?` opens the shortcuts dialog and `Escape` closes it with focus returned; dialogs trap focus. No keyboard trap was found. Not walked by hand in Safari or with a screen reader.

## 10. A second pair of eyes

The lead's independent pass in a real Chrome at 390, 768 and 1440 px is recorded in [ACCEPTANCE.md](ACCEPTANCE.md), section 3. Until it is recorded the project is "built and awaiting review".

## Findings from this review, and what was done

| Finding                                                                | Severity | Fixed                                             |
| ---------------------------------------------------------------------- | -------- | ------------------------------------------------- |
| The review filter persisted after its control disappeared, hiding rows | High     | Yes (the filter applies only in "Needs a person") |
| The Data page overflowed sideways at every width                       | High     | Yes (hidden file input)                           |
| The ledger table scrolled sideways at 320 px                           | Medium   | Yes (row counts under the labels on phones)       |
| Content outside landmarks (banner, live region)                        | Medium   | Yes                                               |
| Select boxes were 23 px tall in WebKit                                 | Medium   | Yes (explicit height, custom arrow)               |
| The demo banner truncated its text at 390 px                           | Low      | Yes (shorter line; the rest hidden under 420 px)  |
| No single undo for a bulk accept                                       | Low      | No: each payment is undone on its own             |
| No indicator of the last successful save                               | Low      | No                                                |
