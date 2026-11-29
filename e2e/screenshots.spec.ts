import { mkdirSync, statSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { generate } from '../scripts/sample-gen.mjs';
import { loadAndMatch } from './helpers';

const OUT = 'docs/screenshots';
const WIDTHS = [320, 360, 390, 412, 768, 1024, 1280, 1440, 1920];
const sizes: string[] = [];

async function shot(page: Page, name: string, fullPage = false) {
  const path = `${OUT}/${name}.png`;
  if (fullPage) {
    // A long page is cut after its first 2,200 px so the file stays small; the top is what a reviewer needs to see.
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    const width = page.viewportSize()?.width ?? 390;
    await page.screenshot({
      path,
      fullPage: true,
      clip: { x: 0, y: 0, width, height: Math.min(height, 2200) },
    });
  } else {
    await page.screenshot({ path });
  }
  const kb = Math.round(statSync(path).size / 1024);
  sizes.push(`${name}: ${kb} KB`);
  expect(kb, `${name} must stay under 400 KB`).toBeLessThan(400);
}

mkdirSync(`${OUT}/states`, { recursive: true });

for (const scheme of ['light', 'dark'] as const) {
  for (const width of WIDTHS) {
    test(`matrix ${width} ${scheme}`, async ({ browser }) => {
      const height = width < 700 ? 844 : width < 1100 ? 1024 : 900;
      const context = await browser.newContext({
        viewport: { width, height },
        colorScheme: scheme,
        hasTouch: width < 700,
        serviceWorkers: 'block',
      });
      const page = await context.newPage();
      await page.goto('/');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await shot(page, `home-first-use-${width}-${scheme}`);
      await loadAndMatch(page);
      await shot(page, `data-${width}-${scheme}`);
      await page.goto('/#/review');
      await page.locator('tbody a.row-link').first().waitFor();
      await shot(page, `review-${width}-${scheme}`);
      await page
        .getByLabel('Best suggestion')
        .selectOption('strong')
        .catch(() => undefined);
      await page.locator('tbody a.row-link').first().click();
      await page.locator('#h-detail').waitFor();
      await page.waitForTimeout(300);
      await shot(page, `review-detail-${width}-${scheme}`);
      await page.goto('/#/reconcile');
      await page.locator('table.ledger').waitFor();
      await shot(page, `reconcile-${width}-${scheme}`);
      await context.close();
    });
  }
}

test('states at 390', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    serviceWorkers: 'block',
    acceptDownloads: true,
  });
  const page = await context.newPage();
  const file = (name: string, text: string) => ({
    name,
    mimeType: 'text/csv',
    buffer: Buffer.from(text),
  });
  const s = `${OUT}/states`;
  const snap = async (n: string, full = false) => {
    await page.waitForTimeout(250);
    await shot(page, `states/${n}`, full);
  };

  // Empty states: nothing loaded yet.
  await page.goto('/#/review');
  await snap('empty-review');
  await page.goto('/#/reconcile');
  await snap('empty-reconcile');
  await page.goto('/#/data');
  await snap('data-empty');

  // A file the app cannot use: empty file, wrong layout, missing columns.
  await page.locator('input[type=file]').first().setInputFiles(file('empty.csv', ' '));
  await expect(page.getByText('This did not work')).toBeVisible();
  await snap('error-empty-file');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      file('odd.csv', 'Receipt No.,Completion Time,Details\nA1,2026-11-03 10:00:00,Pay Bill\n'),
    );
  await expect(page.getByText('Choose the column that holds the account reference')).toBeVisible();
  await snap('mapping-missing-columns', true);

  // Day-first assumption and a statement total that does not match.
  const ambiguous =
    'Receipt No.,Completion Time,Details,Status,Paid In,Withdrawn,Account Reference\nA1,03/11/2026 10:00,Pay Bill,Completed,1500.00,,BB10003\nA2,04/11/2026 11:00,Pay Bill,Completed,2500.00,,BB10008\n';
  await page.getByRole('button', { name: 'Choose a different file' }).first().click();
  await page.locator('input[type=file]').first().setInputFiles(file('layout.csv', ambiguous));
  await expect(page.getByText('Day first was assumed')).toBeVisible();
  await page.getByLabel('Statement total, to check against (optional)').fill('5000');
  await expect(page.getByText('The rows do not add up to the total you entered')).toBeVisible();
  await snap('import-warnings', true);

  // The sample, loaded through the home page.
  await page.goto('/#/');
  await page.getByRole('button', { name: 'Load the sample statement and accounts' }).click();
  await expect(page.getByRole('button', { name: 'Run matching', exact: true })).toBeVisible({
    timeout: 60_000,
  });
  await snap('data-loaded', true);
  await page.getByRole('button', { name: 'Run matching', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: /How the .* payments were settled/ }),
  ).toBeVisible();
  await snap('match-summary', true);

  // Unreadable rows in a file.
  await page.goto('/#/data');
  const messy =
    ambiguous +
    'A3,05/11/2026 12:00,Pay Bill,Completed,ten,,BB10011\n,06/11/2026 12:00,Pay Bill,Completed,10,,BB10012\n';
  await page.locator('input[type=file]').first().setInputFiles(file('messy.csv', messy));
  await expect(page.getByText('could not be read').first()).toBeVisible();
  await snap('import-unreadable-rows', true);

  // Review: zero results, then a suggestion, a matched payment with its explanation, panels.
  await page.goto('/#/review');
  await page.getByLabel(/Search receipt/).fill('zzzzzz');
  await expect(page.getByText('No payment matches this search')).toBeVisible();
  await snap('review-zero-results');
  await page.getByLabel(/Search receipt/).fill('');
  await page.getByLabel('Best suggestion').selectOption('strong');
  await page.locator('tbody a.row-link').first().click();
  await expect(page.locator('#h-detail')).toBeVisible();
  await snap('detail-suggestion', true);
  await page.getByRole('button', { name: 'Choose another account' }).click();
  await page.getByLabel(/Find the account|Change the account/).fill('BB10008');
  await page.getByRole('list', { name: 'Matching accounts' }).getByRole('button').first().click();
  await snap('detail-choose-account', true);
  await page.getByRole('button', { name: 'Split across invoices' }).click();
  await page.getByLabel(/Why\?/).fill('x');
  await snap('detail-split', true);
  await page.getByRole('button', { name: 'Park', exact: true }).click();
  await page.getByRole('button', { name: 'Park', exact: true }).last().click();
  await expect(page.getByText('Say why, in a few words.')).toBeVisible();
  await snap('detail-park-validation', true);
  await page.goto('/#/review');
  await page.getByRole('button', { name: /^Matched/ }).click();
  await page.locator('tbody a.row-link').first().click();
  await expect(page.getByText(/^Matched to/)).toBeVisible();
  await snap('detail-matched-explained', true);
  await page.goto('/#/review');
  await page.getByRole('button', { name: /^Excluded/ }).click();
  await page.locator('tbody a.row-link').first().click();
  await snap('detail-excluded', true);

  // Reconcile, exports, close, closed state, dialogs.
  await page.goto('/#/reconcile');
  await page.locator('table.ledger').waitFor();
  await snap('reconcile-open', true);
  await page.getByRole('button', { name: 'Close November 2026' }).click();
  await snap('dialog-close-period');
  await page.getByRole('button', { name: 'Close the period' }).click();
  await expect(page.getByText('November 2026 is closed')).toBeVisible();
  await snap('reconcile-closed', true);
  await page.goto('/#/data');
  await snap('data-closed-period');
  await page.goto('/#/review');
  await page.locator('tbody a.row-link').first().click();
  await snap('detail-closed-period', true);
  await page.goto('/#/reconcile');
  await page.getByRole('button', { name: 'Reopen with a reason' }).click();
  await snap('dialog-reopen');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Details' }).click();
  await snap('dialog-demo-details');
  await page.keyboard.press('Escape');
  await page.goto('/#/review');
  await page.keyboard.press('?');
  await snap('dialog-shortcuts');
  await page.keyboard.press('Escape');
  await page.goto('/#/help');
  await snap('help', true);
  await page.getByRole('button', { name: 'Clear all data and reset the demo' }).click();
  await snap('dialog-reset');
  await context.close();
  console.log(`\n${sizes.join('\n')}`);
  void s;
});
