# Operations

## What runs, and where

Nothing runs on a server. The product is a static site on **GitHub Pages**, built by `.github/workflows/pages.yml` from `main` and served at <https://victor-wambua.github.io/paybill-reconcile/>. All state is per visitor, in the visitor's browser. No Cloudflare resource, database, secret or gateway is involved, and none is needed.

## Everything created or changed outside the source files

| What                                                                                                | Where                                           | When       | How to undo                                                                                          |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ---------- | ---------------------------------------------------------------------------------------------------- |
| GitHub Pages site, build type "workflow"                                                            | repository settings                             | 2026-11-29 | Settings, Pages, "Unpublish site", or `gh api -X DELETE repos/Victor-Wambua/paybill-reconcile/pages` |
| Repository description, homepage (the live demo) and ten topics                                     | repository settings                             | 2026-11-29 | `gh repo edit` with the old values                                                                   |
| Dependabot configuration and its first two pull requests (one actions group, one TypeScript 7 bump) | `.github/dependabot.yml`, pull requests 1 and 2 | 2026-11-29 | Delete the file; close the pull requests                                                             |
| Release `v0.1.0`                                                                                    | GitHub Releases                                 | 2026-11-30 | `gh release delete v0.1.0` and delete the tag                                                        |

Nothing else: no secret was created or read, no other repository was touched, nothing was deployed outside GitHub Pages.

**For the owner to do by hand:** upload `public/social-preview.png` (1280 by 640 pixels, under 400 KB) in Settings, General, Social preview. GitHub offers no API for that setting.

## Releasing

1. `npm run check`, then the browser suites (`npm run test:e2e`, `npm run axe`, `npm run test:engines`).
2. Update `CHANGELOG.md` and the version in `package.json` and `src/ui/strings.ts`.
3. Push to `main`. CI runs; the Pages workflow runs its tests, builds and deploys.
4. Tag `vX.Y.Z` and create the release with the changelog section as notes.

The service worker's cache name carries a hash of the built file list, so a new build replaces the old cache. A visitor with the page open sees "A new version is ready" and can reload. In a fresh browser context there is nothing cached, which is how the live page is checked after a deploy (service workers can otherwise serve an old build).

## Rolling back

Revert the commit on `main` and push; Pages redeploys the previous build. Visitors' saved databases are not touched by a deploy. A database written by a newer schema is refused by an older build with a message ("made by a newer version"), and "Reset" clears it.

## What the browser holds

One IndexedDB database named `paybill-reconcile` with one record: the SQLite file. Roughly 1 MB per 2,000 rows; a 10,000-row period is a few megabytes. The service worker's cache holds the built files (about 0.5 MB with the database engine and the samples). Nothing is in `localStorage`, `sessionStorage` or cookies (checked by `e2e/privacy.spec.ts`).

To clear it: **Reset demo** (banner, Details) or Help, "Clear all data and reset the demo"; or the browser's own "clear site data".

## Support runbook

| Report                                       | Check                                                                                            | Fix                                                                                                                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| "My work is gone"                            | Same browser and profile? Site data cleared? Private window? A second tab open (last save wins)? | Not recoverable from the app; exports and the period-close summary are the backup. Work in one tab; export before closing a private window |
| "Not saved on this device" banner            | The browser refused storage (private mode, quota, policy)                                        | Free space or leave private mode; the app keeps working in memory; export before closing                                                   |
| "The saved data was made by a newer version" | An older cached build against a newer database                                                   | Reload (the update bar), or Reset                                                                                                          |
| A statement will not map                     | Header names; date layout                                                                        | Use the mapping step; open an issue with the header row only                                                                               |
| A total does not add up                      | The reconciliation refuses to render; the message says integrity or imbalance                    | A bug: export the exceptions and decision log, reset, report with the file layout and no real data                                         |

## Monitoring

None, by design: no telemetry is collected. The CI link check (`npm run links`) verifies relative links; `node scripts/check-links.mjs --live` also fetches the public links and expects `200`.

## Dependencies

Weekly, grouped, at most three open pull requests (`.github/dependabot.yml`). Major TypeScript bumps are held until `typescript-eslint` supports them (TypeScript 7.0.2 failed `npm ci` with ERESOLVE and its pull request was closed with that explanation). `npm audit` is clean at release (see `docs/ACCEPTANCE.md`). Licences are in [LICENSES.md](LICENSES.md); one development-only transitive package (`sentry`, from the Lighthouse tool chain) is under the source-available FSL-1.1-Apache-2.0 and is never shipped.
