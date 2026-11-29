# Contributing

Thank you for looking. This is a portfolio project with a small surface, so the rules are short.

## Ground rules

- **Never use real customer data**, in an issue, a test, a screenshot or a pull request. The sample data is synthetic, and sample phone numbers start `2540`, a prefix no Kenyan number can have.
- **Nothing may leave the browser.** A change that adds a network request, a third-party script, a font, an analytics call or a storage location other than the one IndexedDB record is out of scope. `tests/no-network-static.test.ts` and `e2e/no-network.spec.ts` will fail it.
- **Money is integer cents.** No floating point on the money path.
- **Matching rules are pure functions** with a descriptor and a test table. A rule that is not exact or tidied-exact must not be able to accept on its own unless the user switches it on; fuzzy and name rules never can.

## Set up

Node 22.13 or later.

```bash
npm ci
npm run check
```

`npm run check` runs lint, typecheck, the 269 unit and property tests and the production build. Browser tests need a Chromium; set `CHROME_PATH` if the bundled one does not match:

```bash
npm run test:e2e
npm run axe
```

## A change

1. Open an issue first for anything beyond a small fix, and say which person (clerk, owner, auditor) it helps.
2. Write the test first. A bug fix needs a test that fails without the fix.
3. Keep commits small, with a short imperative message ("Refuse a second file with the same checksum").
4. Update `docs/` if behaviour, limits or decisions change, and `CHANGELOG.md` under *Unreleased*.
5. A pull request needs green CI: format, lint, types, tests, build, secret scan, dependency audit, end-to-end, accessibility, links.

## Copy and design

Plain, concrete sentences. No exclamation marks. Amounts as `KES 1,250`, in tabular figures, never broken across lines. Error messages say what happened and what to do next. All user-facing copy lives in `src/ui/strings.ts` or in the rule descriptors so it can be translated.

## Reporting a statement layout the mapping step cannot read

Use the issue template and paste **only the header row**.
