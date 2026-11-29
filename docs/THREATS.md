# Threat model

STRIDE-lite, written before the code and updated as it was built. Scope: a static page (GitHub Pages) that runs the
whole product in the visitor's browser. There is no server, no account system and no payment.

## Assets

| Asset                                          | Why it matters                                                  |
| ---------------------------------------------- | --------------------------------------------------------------- |
| The statement and customer list the user loads | Names, phone numbers, amounts: personal and commercial data     |
| The decision log                               | The audit trail; its value is that it cannot be quietly changed |
| The reconciliation totals                      | A wrong total is a wrong business decision                      |
| The local database in IndexedDB                | Holds all of the above on a shared device                       |
| The page's code and the service worker         | If replaced, an attacker reads everything the user loads        |

## Actors

1. **The user** (clerk): honest, tired, working to a deadline. Mistakes are the main threat.
2. **A second person on the same device**: can open the same browser profile.
3. **A malicious file**: a CSV crafted to break the parser or the page (formula injection, huge fields, script text).
4. **A network attacker or a compromised third party** on first load or on update.
5. **A malicious or curious insider** with a copy of the exported CSVs.

## Abuse cases and mitigations

| ID  | Abuse case                                                                       | Mitigation                                                                                                                                                                         | Proof                                                                     |
| --- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| T1  | The page sends the statement somewhere                                           | No fetch, XHR, beacon or WebSocket in the code; CSP `connect-src 'self'`; a test records every request in a full run and finds none to another host                                | `e2e/no-network.spec.ts`, `tests/no-network-static.test.ts`               |
| T2  | CSV formula injection in an export (`=HYPERLINK(...)` in a payer name)           | Exports prefix cells that start with `=`, `+`, `-`, `@`, tab or CR with an apostrophe                                                                                              | `tests/csv.test.ts`                                                       |
| T3  | Script text in a payer name or account becomes markup                            | React escapes text; no `dangerouslySetInnerHTML`; CSP forbids inline script                                                                                                        | `tests/no-network-static.test.ts` (forbidden APIs), CSP in `index.html`   |
| T4  | A huge or hostile file exhausts the browser                                      | File size cap (20 MB), row cap (50,000), field length cap (account strings cut at 200 characters for matching, kept whole in storage up to 1,000), parsing in a worker             | `tests/csv.test.ts`, `tests/csv.test.ts and tests/service.import.test.ts` |
| T5  | The same payment is counted twice (re-import, overlapping files, duplicated row) | File checksum unique per period; receipt number deduplicated within and across files; a duplicate is excluded and visible, not dropped                                             | `tests/service.import.test.ts`                                            |
| T6  | One payment credited to two customers                                            | `UNIQUE(row_id)` on matches plus a trigger; property test over random decisions                                                                                                    | `tests/properties.test.ts`, `tests/schema.test.ts`                        |
| T7  | A decision is edited or deleted after the fact                                   | Triggers abort `UPDATE` and `DELETE` on `decisions` and `audit_log`; undo is a new decision                                                                                        | `tests/schema.test.ts`                                                    |
| T8  | A closed period is changed                                                       | Triggers abort inserts and updates of rows, matches and splits belonging to a closed period; reopen is an audited event with a reason                                              | `tests/schema.test.ts`, `tests/service.period.test.ts`                    |
| T9  | A fuzzy or weak guess is accepted automatically                                  | Rule metadata marks fuzzy as never auto-acceptable; property test; settings cannot turn it on                                                                                      | `tests/properties.test.ts`                                                |
| T10 | A reconciliation that does not add up is shown as fine                           | `buildReconciliation` throws when buckets differ from the total; the UI shows a refusal                                                                                            | `tests/reconcile.test.ts`, `tests/properties.test.ts`                     |
| T11 | Phone numbers leak through a screenshot or an export                             | Masked by default on screen and in exports; full number only after an explicit toggle that is not remembered                                                                       | `tests/normalize.test.ts`, `e2e/privacy.spec.ts`                          |
| T12 | Another person on the same device reads the data                                 | Stated plainly on the Help page; one-click "Clear all data"; no remote copy exists. Not mitigated beyond that (no passcode, see residual risk)                                     | `docs/OPERATIONS.md`                                                      |
| T13 | A malicious update of the page                                                   | Served by GitHub Pages over HTTPS; the service worker precaches a content-hashed build and shows "new version ready"; no third-party scripts; Dependabot on weekly grouped updates | CI, `.github/dependabot.yml`                                              |
| T14 | Wrong date format silently shifts payments into another period                   | Date format is explicit in the mapping step; ambiguous day/month input is flagged, not guessed silently                                                                            | `tests/dates.test.ts`                                                     |
| T15 | Money rounding                                                                   | Integer cents only; no floats in the money path; decimal strings parsed by hand                                                                                                    | `tests/money.test.ts`                                                     |
| T16 | Quota exhaustion or blocked storage loses work                                   | Write failures are caught and shown ("Not saved on this device"); the app keeps working in memory; exports always work                                                             | `tests/service.period.test.ts`                                            |
| T17 | Prototype pollution or injection through column mapping names                    | Mapping keys are checked against an allow-list; CSV header names are only ever used as data                                                                                        | `tests/statement.test.ts`                                                 |
| T18 | SQL injection                                                                    | Parameterised statements only; no string-built SQL with user data (checked by a source test)                                                                                       | `tests/no-network-static.test.ts`                                         |

## Residual risk (accepted, stated)

- **No passcode.** Anyone who can open this browser profile can open the data. The Help page says so and offers Clear all
  data. A passcode would need encryption at rest with a key the user remembers; not built (see DECISIONS, "what I would change").
- **The CSP is delivered as a meta tag** because GitHub Pages cannot set headers. `frame-ancestors`, HSTS and
  `X-Content-Type-Options` cannot be set by a page. A framed copy is possible; the app holds no session to hijack.
- **Decision log is tamper-evident only against the app, not against the user.** A person with developer tools can edit
  their own IndexedDB. It is an operator's working log, not a notarised record.
- **Export files leave the browser by the user's own action** and are then outside this model.
- **Clock.** The decision time comes from the device clock; a wrong clock gives wrong timestamps. The statement times are
  stored as given.

## OWASP ASVS Level 1 (items that apply to a static, serverless, no-login app)

| ASVS item                                                                             | Status                                                           | Where proved                                                                                     |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| V1.14 / V14.2 Dependencies tracked and free of known vulnerabilities                  | `npm audit` recorded in `docs/ACCEPTANCE.md`                     | CI `audit` job                                                                                   |
| V5.1 Input validation (type, range, length)                                           | Done for every CSV field and every form                          | `tests/csv.test.ts`, `tests/csv.test.ts and tests/service.import.test.ts`, `tests/money.test.ts` |
| V5.2.1 Sanitise untrusted output (HTML)                                               | Text only through React; no raw HTML sinks                       | `tests/no-network-static.test.ts`                                                                |
| V5.3 Output encoding, SQL injection                                                   | Parameterised queries only                                       | `tests/no-network-static.test.ts`                                                                |
| V5.5 Deserialisation                                                                  | JSON only, from the app's own store; mapping objects validated   | `tests/statement.test.ts`                                                                        |
| V8.1 / V8.3 Client-side data protection, no sensitive data in URLs, minimal retention | No data in URLs or `localStorage`; IndexedDB only; clear control | `e2e/privacy.spec.ts`                                                                            |
| V10.2 No malicious or unneeded code                                                   | No third-party runtime code; licence list in OPERATIONS          | `npm ls --prod`                                                                                  |
| V12 Files: size limits, no execution                                                  | 20 MB cap; files are read as text, never executed                | `tests/csv.test.ts and tests/service.import.test.ts`                                             |
| V13 / V14.5 API and HTTP headers                                                      | Not applicable (no server); CSP via meta                         | `index.html`, `e2e/privacy.spec.ts`                                                              |
| V2, V3, V4 Authentication, sessions, access control                                   | Not applicable (no accounts); stated as a residual risk          | this file                                                                                        |
