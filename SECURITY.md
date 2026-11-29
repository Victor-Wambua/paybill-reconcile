# Security

## Reporting a problem

Please report a vulnerability through GitHub's private vulnerability reporting for this repository (Security tab, "Report a vulnerability"). If that is unavailable, open an issue that says only that you have a security report, and no details, and the owner will arrange a private channel.

Please do not include real customer data in a report. There is no bounty programme and no promise of a response time; reports are read as the owner is able.

## Scope

In scope: the static page and its code in this repository, the service worker, the CSV import and export, the in-browser database, and the build and CI configuration.

Out of scope: browsers, operating systems and GitHub Pages themselves; a person with access to the user's unlocked browser profile (see below); social engineering.

## What this app protects, and what it does not

- **Nothing is uploaded.** There is no server, no account and no analytics. A content security policy (`default-src 'none'`, `connect-src 'self'`) and a test that records every request in a full run enforce that.
- **The data lives in the browser** (IndexedDB), until the user clears it. There is **no passcode and no encryption at rest**: anyone who can open the browser profile can read it. "Reset demo" deletes it.
- **The decision log is a working log.** It is append-only against the app (database triggers), not against a person with developer tools.
- The content security policy is a `<meta>` tag because GitHub Pages cannot set headers, so `frame-ancestors` and HSTS are not available to the page itself.

The full threat model, with the test that proves each mitigation, is in [docs/THREATS.md](docs/THREATS.md).

## Handling secrets

There are none in this repository, and none are needed. `npm run secrets` scans tracked files in CI. Never commit a token, key or real statement.
